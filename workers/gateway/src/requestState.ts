/// <reference types="@cloudflare/workers-types" />

import { DurableObject } from 'cloudflare:workers';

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
    const inserted = this.ctx.storage.sql.exec<{ key: string }>(`
      INSERT INTO request_state (key, value, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
      WHERE request_state.expires_at <= ?
      RETURNING key
    `, key, value, expiresAt, now).toArray();
    if (inserted.length === 0) return false;
    await this.scheduleExpiry(expiresAt);
    return true;
  }

  async get(key: string): Promise<string | null> {
    const rows = this.ctx.storage.sql.exec<{ value: string }>(
      'SELECT value FROM request_state WHERE key = ? AND expires_at > ?', key, Date.now(),
    );
    return rows.toArray()[0]?.value ?? null;
  }

  async put(key: string, value: string, ttlSeconds: number): Promise<void> {
    const expiresAt = Date.now() + ttlSeconds * 1_000;
    this.ctx.storage.sql.exec(`
      INSERT INTO request_state (key, value, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
    `, key, value, expiresAt);
    await this.scheduleExpiry(expiresAt);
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
