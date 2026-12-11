/// <reference types="@cloudflare/workers-types" />

import { DurableObject } from 'cloudflare:workers';
import {
  existingWriteOutcome, parseIdempotencyRecord, PENDING_TTL_SECONDS, RESULT_TTL_SECONDS,
  type IdempotencyResult, type IdempotencyStart,
} from './idempotency';

/** Short-lived gateway state, scoped to one network and authenticated wallet. */
export class GatewayRequestState extends DurableObject<unknown> {
  private nextAlarmAt: number | null = null;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS request_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS request_state_expiry ON request_state (expires_at);
    `);
  }

  async reserve(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    const expiresAt = now + ttlSeconds * 1_000;
    if (!this.reserveRow(key, value, now, expiresAt)) return false;
    await this.scheduleExpiry(expiresAt);
    return true;
  }

  async authorizeWrite(input: {
    readonly nonceKey: string;
    readonly nonceTtlSeconds: number;
    readonly storageKey: string;
    readonly bodyHash: string;
  }): Promise<IdempotencyStart | null> {
    const now = Date.now();
    const nonceExpiry = now + input.nonceTtlSeconds * 1_000;
    const { nonceKey, storageKey, bodyHash } = input;
    const result = this.ctx.storage.transactionSync((): IdempotencyStart | null => {
      if (!this.reserveRow(nonceKey, '1', now, nonceExpiry)) return null;
      const existing = existingWriteOutcome(parseIdempotencyRecord(this.readRow(storageKey, now)), bodyHash, now);
      if (existing !== null) return existing;
      const pending = {
        state: 'pending', bodyHash, lease: nonceKey, leaseUntilMs: now + PENDING_TTL_SECONDS * 1_000,
      };
      this.putRow(storageKey, JSON.stringify(pending), now + RESULT_TTL_SECONDS * 1_000);
      return { status: 'new', storageKey, lease: nonceKey };
    });
    if (result !== null) await this.scheduleExpiry(nonceExpiry);
    return result;
  }

  async finishWrite(
    storageKey: string, lease: string, bodyHash: string, result?: IdempotencyResult,
  ): Promise<void> {
    const now = Date.now();
    const expiresAt = now + RESULT_TTL_SECONDS * 1_000;
    this.ctx.storage.transactionSync(() => {
      const current = parseIdempotencyRecord(this.readRow(storageKey, now));
      if (current?.state !== 'pending' || current.bodyHash !== bodyHash || current.lease !== lease) {
        throw new Error('Write reservation changed.');
      }
      this.putRow(storageKey, JSON.stringify(result ?? { state: 'uncertain', bodyHash }), expiresAt);
    });
    await this.scheduleExpiry(expiresAt);
  }

  private reserveRow(key: string, value: string, now: number, expiresAt: number): boolean {
    return this.ctx.storage.sql.exec<{ key: string }>(`
      INSERT INTO request_state (key, value, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
      WHERE request_state.expires_at <= ?
      RETURNING key
    `, key, value, expiresAt, now).toArray().length > 0;
  }

  async get(key: string): Promise<string | null> {
    return this.readRow(key, Date.now());
  }

  private readRow(key: string, now: number): string | null {
    const rows = this.ctx.storage.sql.exec<{ value: string }>(
      'SELECT value FROM request_state WHERE key = ? AND expires_at > ?', key, now,
    );
    return rows.toArray()[0]?.value ?? null;
  }

  async put(key: string, value: string, ttlSeconds: number): Promise<void> {
    const expiresAt = Date.now() + ttlSeconds * 1_000;
    this.putRow(key, value, expiresAt);
    await this.scheduleExpiry(expiresAt);
  }

  private putRow(key: string, value: string, expiresAt: number): void {
    this.ctx.storage.sql.exec(`
      INSERT INTO request_state (key, value, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
    `, key, value, expiresAt);
  }

  async delete(key: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM request_state WHERE key = ?', key);
  }

  async release(key: string, value: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM request_state WHERE key = ? AND value = ?', key, value);
  }

  override async alarm(): Promise<void> {
    this.nextAlarmAt = null;
    this.ctx.storage.sql.exec('DELETE FROM request_state WHERE expires_at <= ?', Date.now());
    const { nextExpiry } = this.ctx.storage.sql.exec<{ nextExpiry: number | null }>(
      'SELECT MIN(expires_at) AS nextExpiry FROM request_state',
    ).one();
    if (nextExpiry !== null) await this.scheduleExpiry(nextExpiry);
  }

  private async scheduleExpiry(expiresAt: number): Promise<void> {
    if (this.nextAlarmAt !== null && this.nextAlarmAt <= expiresAt) return;
    const scheduledAt = await this.ctx.storage.getAlarm();
    if (scheduledAt === null || expiresAt < scheduledAt) {
      await this.ctx.storage.setAlarm(expiresAt);
      this.nextAlarmAt = expiresAt;
    } else {
      this.nextAlarmAt = scheduledAt;
    }
  }
}

export type RequestState = DurableObjectStub<GatewayRequestState>;
