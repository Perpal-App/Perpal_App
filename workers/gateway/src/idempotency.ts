import type { DispatchResult } from './rpcDispatch';

export const PENDING_TTL_SECONDS = 120;
export const RESULT_TTL_SECONDS = 6 * 60 * 60;
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;

export function isIdempotencyKey(key: string | null): key is string {
  return key !== null && KEY_PATTERN.test(key);
}

export type IdempotencyRecord =
  | { readonly state: 'pending'; readonly bodyHash: string; readonly lease?: string; readonly leaseUntilMs?: number }
  | { readonly state: 'uncertain'; readonly bodyHash: string }
  | {
      readonly state: 'done';
      readonly bodyHash: string;
      readonly responseBody: string;
      readonly provider: string;
      readonly routing: DispatchResult['routing'];
      readonly writeOutcome?: 'accepted' | 'rejected';
    };

export type IdempotencyResult = Extract<IdempotencyRecord, { state: 'done' }>;
export type IdempotencyStart =
  | { readonly status: 'new'; readonly storageKey: string; readonly lease: string }
  | { readonly status: 'replay'; readonly record: IdempotencyResult }
  | { readonly status: 'conflict' | 'in-flight' | 'invalid-key' };

export function parseIdempotencyRecord(value: string | null): IdempotencyRecord | null {
  if (value === null) return null;
  const row = JSON.parse(value) as IdempotencyRecord;
  if (typeof row.bodyHash !== 'string' || !['pending', 'uncertain', 'done'].includes(row.state)) {
    throw new Error('Invalid idempotency record.');
  }
  if (row.state === 'done' && row.writeOutcome === undefined) {
    const previous = JSON.parse(row.responseBody) as { result?: unknown; error?: unknown } | null;
    if (typeof previous?.result !== 'string' || previous.error !== undefined) {
      // Before outcomes were tracked, every provider response was persisted as a final result.
      return { state: 'uncertain', bodyHash: row.bodyHash };
    }
  }
  return row;
}

export function existingWriteOutcome(
  record: IdempotencyRecord | null, bodyHash: string, now: number,
): Exclude<IdempotencyStart, { status: 'new' }> | null {
  if (record === null) return null;
  if (record.bodyHash !== bodyHash) return { status: 'conflict' };
  if (record.state === 'done') return { status: 'replay', record };
  if (record.state === 'pending' && (record.leaseUntilMs === undefined || record.leaseUntilMs > now)) {
    return { status: 'in-flight' };
  }
  return null;
}
