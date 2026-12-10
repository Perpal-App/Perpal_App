import { DurableObject } from 'cloudflare:workers';

import { priceAlertPushText } from '../../../src/integrations/price-alerts/notificationText';
import {
  alertAssetKey, MAX_ACTIVE_ALERTS, MAX_ALERT_HISTORY, meetsAlertTarget, nextPriceAlertState, normalizedAlertTarget,
  parseAlertAsset, parseAlertQuote, parsePriceAlert,
  type AlertQuote, type AlertRequest,
} from '../../../src/integrations/price-alerts/protocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import type { WorkerEnv } from './env';
import { priceAlertPushConfigured, readPriceAlertReceipts, sendPriceAlertPush } from './priceAlertPush';
import { freshAlertQuote, loadAlertPrices, loadLastTradePrices } from './priceAlertQuotes';

type StoredAlert = {
  id: string; owner: string; asset_key: string; asset: string; direction: 'above' | 'below'; target: string;
  created_ms: number; armed: number | null; last_sample_ms: number; last_feed: string; trigger: string | null;
};
type Outbox = {
  rowid: number; alert_id: string; owner: string; token: string; ticket: string | null; attempts: number;
  asset: string; direction: string; target: string; trigger: string;
};
type AlertResponse =
  | { readonly alerts: NonNullable<ReturnType<typeof parsePriceAlert>>[] }
  | { readonly quote: AlertQuote | null }
  | { readonly quotes: Record<string, AlertQuote> }
  | { readonly ok: true }
  | { readonly error: 'alert_limit' | 'alert_conflict' | 'push_unavailable' | 'idempotency_conflict' };

const POLL_BATCH = 80;
const TRADE_FALLBACK_BATCH = 4;
const PUSH_BATCH = 50;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_DEVICES = 4;
export const PRICE_ALERTS_OBJECT = 'mainnet';

function queuedPushText(job: Outbox): { readonly title: string; readonly body: string } | null {
  try {
    const asset = parseAlertAsset(JSON.parse(job.asset) as unknown);
    const target = normalizedAlertTarget(job.target);
    const trigger = parseAlertQuote(JSON.parse(job.trigger) as unknown);
    if (asset === null || target === null || trigger === null) return null;
    if (job.direction !== 'above' && job.direction !== 'below') return null;
    return priceAlertPushText(asset, job.direction, target, trigger.price);
  } catch {
    return null;
  }
}

export class PriceAlertsState extends DurableObject<WorkerEnv> {
  private readonly sql: SqlStorage;
  private checking = false;
  private delivering = false;
  private readonly previewRequests = new Map<string, Promise<AlertQuote | null>>();

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS alerts (
        owner TEXT NOT NULL, id TEXT NOT NULL, asset_key TEXT NOT NULL, asset TEXT NOT NULL,
        direction TEXT NOT NULL, target TEXT NOT NULL, created_ms INTEGER NOT NULL,
        armed INTEGER, last_sample_ms INTEGER NOT NULL DEFAULT 0, last_feed TEXT NOT NULL DEFAULT 'spot', trigger TEXT,
        PRIMARY KEY (owner, id)
      );
      CREATE INDEX IF NOT EXISTS alert_asset ON alerts (asset_key, trigger);
      CREATE TABLE IF NOT EXISTS samples (
        asset_key TEXT PRIMARY KEY, checked_ms INTEGER NOT NULL, quote TEXT
      );
      CREATE TABLE IF NOT EXISTS trade_fallback_reads (
        asset_key TEXT PRIMARY KEY, checked_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS devices (
        device_id TEXT PRIMARY KEY, owner TEXT NOT NULL, token TEXT NOT NULL UNIQUE, updated_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS push_device_owner ON devices (owner, updated_ms);
      CREATE TABLE IF NOT EXISTS push_jobs (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL, alert_id TEXT NOT NULL, token TEXT NOT NULL, due_ms INTEGER NOT NULL,
        created_ms INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, ticket TEXT,
        UNIQUE (owner, alert_id, token)
      );
      CREATE INDEX IF NOT EXISTS push_due ON push_jobs (due_ms);
      CREATE TABLE IF NOT EXISTS alert_requests (
        owner TEXT NOT NULL, key TEXT NOT NULL, body_hash TEXT NOT NULL, result TEXT NOT NULL,
        created_ms INTEGER NOT NULL, PRIMARY KEY (owner, key)
      );
      CREATE INDEX IF NOT EXISTS alert_request_expiry ON alert_requests (created_ms);
    `);
    if (!this.sql.exec('SELECT * FROM alerts LIMIT 0').columnNames.includes('last_feed')) {
      this.sql.exec("ALTER TABLE alerts ADD COLUMN last_feed TEXT NOT NULL DEFAULT 'spot'");
    }
  }

  async request(owner: string, input: AlertRequest, key: string, bodyHash: string): Promise<AlertResponse> {
    if (input.action === 'quote') return { quote: await this.preview(alertAssetKey(input.asset)) };
    if (input.action === 'watch') {
      const keys = [...new Set(input.assets.map(alertAssetKey))];
      const quotes = new Map<string, AlertQuote>();
      const missing = keys.filter((key) => {
        const quote = this.readSample(key);
        if (!freshAlertQuote(quote) || Date.now() - quote.observedAtMs > MINUTE) return true;
        quotes.set(key, quote);
        return false;
      });
      const loaded = await loadAlertPrices(this.env, missing);
      const unresolved = missing.filter((key) => !loaded.has(key) && isSwapMint(key)).slice(0, TRADE_FALLBACK_BATCH);
      for (const [key, quote] of await loadLastTradePrices(this.env, unresolved)) loaded.set(key, quote);
      for (const [key, quote] of loaded) {
        this.storeSample(key, quote);
        quotes.set(key, quote);
      }
      return { quotes: Object.fromEntries(quotes) };
    }
    if (input.action === 'list') {
      const rows = this.sql.exec<StoredAlert>(`
        SELECT * FROM alerts WHERE owner = ?
        ORDER BY (trigger IS NOT NULL), created_ms DESC LIMIT ?
      `, owner, MAX_ACTIVE_ALERTS + MAX_ALERT_HISTORY).toArray();
      return {
        alerts: rows.flatMap((row) => parsePriceAlert({
          id: row.id, asset: JSON.parse(row.asset) as unknown, direction: row.direction, target: row.target,
          createdAtMs: row.created_ms, trigger: row.trigger === null ? null : JSON.parse(row.trigger) as unknown,
        }) ?? []),
      };
    }
    return this.ctx.storage.transactionSync(() => {
      const existing = this.sql.exec<{ body_hash: string; result: string }>(
        'SELECT body_hash, result FROM alert_requests WHERE owner = ? AND key = ?', owner, key,
      ).toArray()[0];
      if (existing !== undefined) {
        return existing.body_hash === bodyHash ? JSON.parse(existing.result) as AlertResponse : { error: 'idempotency_conflict' };
      }
      const now = Date.now();
      const result = this.mutate(owner, input, now);
      this.sql.exec('INSERT INTO alert_requests VALUES (?, ?, ?, ?, ?)', owner, key, bodyHash, JSON.stringify(result), now);
      return result;
    });
  }

  private mutate(owner: string, input: Exclude<AlertRequest, { action: 'quote' | 'watch' | 'list' }>, now: number): AlertResponse {
    if (input.action === 'remove') {
      this.sql.exec('DELETE FROM alerts WHERE owner = ? AND id = ?', owner, input.id);
      this.sql.exec('DELETE FROM push_jobs WHERE owner = ? AND alert_id = ?', owner, input.id);
      return { ok: true };
    }
    if (input.action === 'device') {
      if (input.token === null) {
        this.sql.exec('DELETE FROM devices WHERE owner = ? AND device_id = ?', owner, input.deviceId);
      } else {
        if (!priceAlertPushConfigured(this.env)) return { error: 'push_unavailable' };
        this.sql.exec('DELETE FROM devices WHERE token = ? OR device_id = ?', input.token, input.deviceId);
        this.sql.exec('INSERT INTO devices VALUES (?, ?, ?, ?)', input.deviceId, owner, input.token, now);
        this.sql.exec(`DELETE FROM devices WHERE owner = ? AND device_id IN (
          SELECT device_id FROM devices WHERE owner = ? ORDER BY updated_ms DESC LIMIT -1 OFFSET ?
        )`, owner, owner, MAX_DEVICES);
      }
      return { ok: true };
    }
    const assetKey = alertAssetKey(input.asset);
    const active = this.sql.exec<StoredAlert>('SELECT * FROM alerts WHERE owner = ? AND id = ?', owner, input.id).toArray()[0];
    if (active !== undefined && (active.asset_key !== assetKey || active.trigger !== null)) return { error: 'alert_conflict' };
    if (active === undefined && this.sql.exec<{ count: number }>(
      'SELECT COUNT(*) AS count FROM alerts WHERE owner = ? AND trigger IS NULL', owner,
    ).one().count >= MAX_ACTIVE_ALERTS) return { error: 'alert_limit' };
    if (active !== undefined && active.direction === input.direction && active.target === input.target) return { ok: true };
    const sample = this.readSample(assetKey);
    const first = freshAlertQuote(sample, now) ? Number(!meetsAlertTarget(input.direction, sample.price, input.target)) : null;
    this.sql.exec(`
      INSERT INTO alerts (owner, id, asset_key, asset, direction, target, created_ms, armed, last_sample_ms, last_feed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (owner, id) DO UPDATE SET direction = excluded.direction, target = excluded.target,
        created_ms = excluded.created_ms, armed = excluded.armed, last_sample_ms = excluded.last_sample_ms,
        last_feed = excluded.last_feed
    `, owner, input.id, assetKey, JSON.stringify(input.asset), input.direction, input.target,
    now, first, sample?.observedAtMs ?? 0, sample?.feed ?? 'spot');
    return { ok: true };
  }

  private readSample(key: string) {
    const raw = this.sql.exec<{ quote: string | null }>('SELECT quote FROM samples WHERE asset_key = ?', key).toArray()[0]?.quote;
    return raw == null ? null : parseAlertQuote(JSON.parse(raw) as unknown);
  }

  private storeSample(key: string, quote: AlertQuote) {
    const prior = this.readSample(key);
    if (prior !== null && prior.observedAtMs >= quote.observedAtMs) return;
    this.sql.exec(`
      INSERT INTO samples VALUES (?, 0, ?)
      ON CONFLICT (asset_key) DO UPDATE SET quote = excluded.quote
    `, key, JSON.stringify(quote));
  }

  private async preview(key: string): Promise<AlertQuote | null> {
    const cached = this.readSample(key);
    if (cached !== null && freshAlertQuote(cached) && Date.now() - cached.observedAtMs <= MINUTE) return cached;
    const running = this.previewRequests.get(key);
    if (running !== undefined) return running;
    const request = loadAlertPrices(this.env, [key]).then(async (quotes) => {
      const next = quotes.get(key) ?? (isSwapMint(key) ? (await loadLastTradePrices(this.env, [key])).get(key) : undefined);
      if (next !== undefined) this.storeSample(key, next);
      const latest = this.readSample(key);
      return freshAlertQuote(latest) ? latest : null;
    }).finally(() => this.previewRequests.delete(key));
    this.previewRequests.set(key, request);
    return await request;
  }

  async tick(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    const now = Date.now();
    // Drain already-triggered jobs while the next price batch loads.
    const delivery = this.deliverDue();
    void delivery.catch(() => undefined);
    try {
      try {
        const unresolved: string[] = [];
        for (let page = 0; page < 2 && Date.now() - now < 12_000; page++) {
          const keys = this.sql.exec<{ asset_key: string }>(`
            SELECT DISTINCT alerts.asset_key FROM alerts LEFT JOIN samples USING (asset_key)
            WHERE alerts.trigger IS NULL AND COALESCE(samples.checked_ms, 0) < ?
            ORDER BY COALESCE(samples.checked_ms, 0), alerts.asset_key LIMIT ?
          `, now, POLL_BATCH).toArray().map((row) => row.asset_key);
          if (keys.length === 0) break;
          for (const key of keys) {
            this.sql.exec(`
              INSERT INTO samples VALUES (?, ?, NULL)
              ON CONFLICT (asset_key) DO UPDATE SET checked_ms = excluded.checked_ms
            `, key, now);
          }
          const quotes = await loadAlertPrices(this.env, keys);
          unresolved.push(...keys.filter((key) => !quotes.has(key)));
          for (const [key, quote] of quotes) this.recordSample(key, quote);
          if (keys.length < POLL_BATCH || quotes.size === 0) break;
        }
        for (const [key, quote] of await this.loadTradeFallback(unresolved, now)) this.recordSample(key, quote);
      } finally {
        await delivery.catch(() => undefined);
        await this.deliverDue();
        this.sql.exec('DELETE FROM alert_requests WHERE created_ms < ?', now - DAY);
        this.sql.exec(`DELETE FROM samples WHERE NOT EXISTS (
          SELECT 1 FROM alerts WHERE alerts.asset_key = samples.asset_key AND trigger IS NULL
        )`);
        this.sql.exec('DELETE FROM trade_fallback_reads WHERE checked_ms < ?', now - DAY);
        this.sql.exec('DELETE FROM push_jobs WHERE created_ms < ?', now - DAY);
      }
    } finally {
      this.checking = false;
    }
  }

  override async alarm(): Promise<void> {
    await this.deliverDue();
  }

  private loadTradeFallback(keys: readonly string[], now: number): Promise<Map<string, AlertQuote>> {
    const mints = keys.filter(isSwapMint);
    if (mints.length === 0) return Promise.resolve(new Map());
    const checked = new Map<string, number>();
    for (let offset = 0; offset < mints.length; offset += POLL_BATCH) {
      const keys = mints.slice(offset, offset + POLL_BATCH);
      const rows = this.sql.exec<{ asset_key: string; checked_ms: number }>(
        `SELECT asset_key, checked_ms FROM trade_fallback_reads WHERE asset_key IN (${keys.map(() => '?').join(',')})`, ...keys,
      );
      for (const row of rows) checked.set(row.asset_key, row.checked_ms);
    }
    const batch = mints.sort((a, b) => (checked.get(a) ?? 0) - (checked.get(b) ?? 0)).slice(0, TRADE_FALLBACK_BATCH);
    for (const key of batch) this.sql.exec('INSERT OR REPLACE INTO trade_fallback_reads VALUES (?, ?)', key, now);
    return loadLastTradePrices(this.env, batch);
  }

  private recordSample(key: string, quote: AlertQuote) {
    const now = Date.now();
    if (!freshAlertQuote(quote, now)) return;
    const latest = this.readSample(key);
    if (latest !== null && latest.observedAtMs > quote.observedAtMs) return;
    this.ctx.storage.transactionSync(() => {
      this.storeSample(key, quote);
      const rows = this.sql.exec<StoredAlert>(`
        SELECT * FROM alerts WHERE asset_key = ? AND trigger IS NULL AND created_ms < ? AND last_sample_ms < ?
      `, key, quote.observedAtMs, quote.observedAtMs).toArray();
      const feed = quote.feed ?? 'spot';
      for (const row of rows) {
        const next = nextPriceAlertState({
          direction: row.direction, target: row.target, armed: row.armed === 1 && row.last_feed === feed, createdAtMs: row.created_ms,
          lastSampleMs: row.last_sample_ms,
        }, quote, now);
        if (next === 'ignore') continue;
        if (next !== 'trigger') {
          this.sql.exec('UPDATE alerts SET armed = ?, last_sample_ms = ?, last_feed = ? WHERE owner = ? AND id = ?',
            Number(next === 'arm'), quote.observedAtMs, feed, row.owner, row.id);
          continue;
        }
        this.sql.exec('UPDATE alerts SET trigger = ?, last_sample_ms = ? WHERE owner = ? AND id = ?',
          JSON.stringify(quote), quote.observedAtMs, row.owner, row.id);
        const queued = this.sql.exec(`
          INSERT OR IGNORE INTO push_jobs (owner, alert_id, token, due_ms, created_ms)
          SELECT owner, ?, token, ?, ? FROM devices WHERE owner = ?
        `, row.id, now, now, row.owner);
        if (queued.rowsWritten === 0) console.info('[Price alerts]', { event: 'push_device_missing' });
        this.sql.exec(`DELETE FROM alerts WHERE owner = ? AND id IN (
          SELECT id FROM alerts WHERE owner = ? AND trigger IS NOT NULL
          ORDER BY last_sample_ms DESC, id LIMIT -1 OFFSET ?
        )`, row.owner, row.owner, MAX_ALERT_HISTORY);
      }
    });
  }

  private async deliverDue() {
    if (this.delivering || !priceAlertPushConfigured(this.env)) return;
    this.delivering = true;
    try {
      const started = performance.now();
      for (let page = 0; page < 2 && performance.now() - started < 9_000; page++) {
        if (await this.deliver(Date.now()) < PUSH_BATCH) return;
      }
      const now = Date.now();
      const due = this.sql.exec('SELECT 1 FROM push_jobs WHERE due_ms <= ? LIMIT 1', now).toArray().length > 0;
      if (due) await this.ctx.storage.setAlarm(now + 1_000);
    } finally {
      this.delivering = false;
    }
  }

  private async deliver(now: number): Promise<number> {
    this.sql.exec(`DELETE FROM push_jobs WHERE NOT EXISTS (
      SELECT 1 FROM devices WHERE devices.token = push_jobs.token AND devices.owner = push_jobs.owner
    )`);
    const jobs = this.sql.exec<Outbox>(`
      SELECT job.rowid, job.alert_id, job.owner, job.token, job.ticket, job.attempts,
        alert.asset, alert.direction, alert.target, alert.trigger
      FROM push_jobs AS job JOIN alerts AS alert ON alert.owner = job.owner AND alert.id = job.alert_id
      WHERE job.due_ms <= ? AND alert.trigger IS NOT NULL
      ORDER BY job.due_ms LIMIT ?
    `, now, PUSH_BATCH).toArray().flatMap((job) => {
      const text = queuedPushText(job);
      if (text === null) {
        this.sql.exec('DELETE FROM push_jobs WHERE rowid = ?', job.rowid);
        return [];
      }
      return [{ ...job, ...text }];
    });
    for (const job of jobs) {
      this.sql.exec('UPDATE push_jobs SET attempts = attempts + 1, due_ms = ? WHERE rowid = ?',
        now + MINUTE * (job.ticket === null ? 2 ** job.attempts : 15), job.rowid);
    }
    for (const ticketed of [false, true]) {
      const batch = jobs.filter((job) => (job.ticket !== null) === ticketed);
      if (batch.length === 0) continue;
      try {
        const statuses = ticketed
          ? await readPriceAlertReceipts(this.env, batch.map((job) => job.ticket!))
          : await sendPriceAlertPush(this.env, batch.map((job) => ({ alertId: job.alert_id, token: job.token, title: job.title, body: job.body })));
        for (const [index, job] of batch.entries()) {
          const status = statuses[index];
          if (status?.kind === 'ticket') {
            this.sql.exec('UPDATE push_jobs SET ticket = ?, attempts = 0, due_ms = ? WHERE rowid = ?',
              status.id, now + 15 * MINUTE, job.rowid);
            continue;
          }
          if (status?.kind === 'invalid') {
            this.sql.exec('DELETE FROM devices WHERE owner = ? AND token = ?', job.owner, job.token);
          }
          if (status?.kind !== 'retry' || job.attempts >= 3) this.sql.exec('DELETE FROM push_jobs WHERE rowid = ?', job.rowid);
        }
      } catch {
        for (const job of batch) {
          if (job.attempts >= 3) this.sql.exec('DELETE FROM push_jobs WHERE rowid = ?', job.rowid);
        }
        console.warn('[Price alerts]', { event: 'push_delivery_unavailable', ticketed, count: batch.length });
      }
    }
    return jobs.length;
  }
}
