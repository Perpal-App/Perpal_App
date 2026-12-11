import { DIGEST_HOUR_MS, DIGEST_WINDOW_MS } from '../../../src/integrations/solana/portfolioDigestProtocol';
import { quoteUnits } from './portfolioDigestPrices';
import { fetchDigestJson, record } from './portfolioDigestSolana';

export type DigestWallet = { readonly owner: string; readonly trader: string };

export type PhoenixDigest = {
  readonly completed: { readonly count: number; readonly netPnl: bigint | null } | null;
  readonly equity: {
    readonly start: bigint;
    readonly end: bigint;
    readonly deposits: bigint;
    readonly withdrawals: bigint;
  } | null;
};

type PhoenixRead = {
  readonly wallet: DigestWallet;
  readonly origin: string;
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly activityEndAtMs: number;
  readonly signal: AbortSignal;
  readonly readFirstActivity?: () => Promise<number | null>;
  readonly read?: (path: string) => Promise<unknown>;
  readonly historyStartAtMs?: number;
};

const UNINITIALIZED_EQUITY = { start: 0n, end: 0n, deposits: 0n, withdrawals: 0n } as const;

export async function readPhoenixDigest(input: PhoenixRead): Promise<PhoenixDigest> {
  const { origin, signal, wallet, startAtMs, endAtMs, activityEndAtMs, readFirstActivity } = input;
  const get = input.read ?? ((path: string) => fetchDigestJson(new URL(path, origin), signal));
  const [completed, equity] = await Promise.all([
    readCompletedPhoenixPositions(get, wallet.owner, Math.max(startAtMs, activityEndAtMs - DIGEST_WINDOW_MS), activityEndAtMs)
      .catch(() => null),
    readEquity(get, wallet, startAtMs, endAtMs, input.historyStartAtMs ?? startAtMs, readFirstActivity).catch(() => null),
  ]);
  return { completed: completed ?? (equity === UNINITIALIZED_EQUITY ? { count: 0, netPnl: 0n } : null), equity };
}

async function readEquity(
  get: (path: string) => Promise<unknown>,
  wallet: DigestWallet,
  startAtMs: number,
  endAtMs: number,
  historyStartAtMs: number,
  readFirstActivity?: () => Promise<number | null>,
): Promise<PhoenixDigest['equity']> {
  const state = record(await get(`/v1/trader/state/${wallet.owner}?traderPdaIndex=0`));
  if (state.authority !== wallet.owner || state.traderPdaIndex !== 0) throw new Error('Unexpected Phoenix authority.');
  const snapshot = record(state.snapshot);
  if (!Array.isArray(snapshot.subaccounts)) throw new Error('Missing Phoenix subaccounts.');
  if (snapshot.subaccounts.length === 0 && record(snapshot.capabilities).state === 'uninitialized') {
    return UNINITIALIZED_EQUITY;
  }

  const root = snapshot.subaccounts.map(record).find((row) => row.subaccountIndex === 0);
  const crossOnly = root !== undefined && snapshot.subaccounts.length === 1 &&
    Array.isArray(root.escrowRequests) && root.escrowRequests.length === 0 &&
    !((root.spotCollaterals as Array<{ balance: string }> | undefined) ?? []).some((row) => BigInt(row.balance) !== 0n);
  if (!crossOnly) return null;

  const [current, history, collateral] = await Promise.all([
    get(`/v1/view/trader/${wallet.trader}`),
    get(`/v1/traders/${wallet.trader}/portfolio-values?resolution=1h&startTime=${historyStartAtMs - DIGEST_HOUR_MS}&endTime=${endAtMs}&limit=180`),
    readCollateralHistory(get, wallet.owner, startAtMs, endAtMs),
  ]);
  const identity = record(current);
  if (identity.traderKey !== wallet.trader || identity.authority !== wallet.owner ||
      identity.traderPdaIndex !== 0 || identity.traderSubaccountIndex !== 0) {
    return null;
  }
  let end = phoenixEquityAt(history, endAtMs);
  let start = phoenixEquityAt(history, startAtMs);
  if ((start === null || end === null) && readFirstActivity !== undefined) {
    const firstAtMs = await readFirstActivity();
    if (firstAtMs !== null && firstAtMs >= startAtMs) {
      start ??= 0n;
      if (firstAtMs >= endAtMs) end ??= 0n;
    }
  }
  if (start === null || end === null) return null;

  let deposits = 0n;
  let withdrawals = 0n;
  for (const row of collateral) {
    if (Number(row.traderPdaIndex) !== 0 || Number(row.traderSubaccountIndex) !== 0 ||
        (row.eventType !== 'deposit' && row.eventType !== 'withdrawal')) return null;
    const amount = collateralBaseUnits(row.amount);
    const magnitude = amount < 0n ? -amount : amount;
    if (row.eventType === 'deposit') deposits += magnitude;
    else withdrawals += magnitude;
  }
  return { start, end, deposits, withdrawals };
}

function collateralBaseUnits(value: unknown): bigint {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d{1,20}$/u.test(value)) return BigInt(value);
  throw new Error('Invalid Phoenix collateral amount.');
}

function timestamp(value: unknown): number {
  const time = typeof value === 'string' && !/^\d{1,13}$/u.test(value) ? Date.parse(value) : Number(value);
  if (!Number.isSafeInteger(time) || time <= 0) throw new Error('Invalid Phoenix timestamp.');
  return time < 100_000_000_000 ? time * 1000 : time;
}

export function phoenixEquityAt(value: unknown, atMs: number): bigint | null {
  if (!Array.isArray(value) || value.length > 180) return null;
  // Phoenix labels an hourly bucket by the next hour and includes activity through its last second.
  const matches = value.map(record).filter((row) => timestamp(row.timestamp) === atMs &&
    timestamp(row.startTime) === atMs - DIGEST_HOUR_MS && timestamp(row.endTime) === atMs - 1000);
  return matches.length === 1 ? quoteUnits(matches[0]?.value) : null;
}

async function readCollateralHistory(
  get: (path: string) => Promise<unknown>, owner: string,
  startAtMs: number, endAtMs: number,
): Promise<readonly Record<string, unknown>[]> {
  const rows = new Map<string, Record<string, unknown>>();
  let cursor: string | undefined;
  for (let page = 0; page < 4; page += 1) {
    const query = new URLSearchParams({ pdaIndex: '0', limit: '100' });
    if (cursor !== undefined) query.set('nextCursor', cursor);
    const response = record(await get(`/v1/trader/${owner}/collateral-history?${query}`));
    if (!Array.isArray(response.data) || response.data.length > 100 || typeof response.hasMore !== 'boolean') {
      throw new Error('Invalid Phoenix history page.');
    }
    let beforeWindow = false;
    for (const item of response.data.map(record)) {
      const time = timestamp(item.timestamp);
      beforeWindow ||= time < startAtMs;
      if (time >= startAtMs && time < endAtMs) {
        if (!['slot', 'slotIndex', 'eventIndex'].every((key) => /^\d{1,16}$/u.test(String(item[key])))) {
          throw new Error('Invalid Phoenix history event.');
        }
        rows.set(`${item.slot}:${item.slotIndex}:${item.eventIndex}`, item);
      }
    }
    if (!response.hasMore || beforeWindow) return [...rows.values()];
    const next = response.nextCursor;
    if (typeof next !== 'string' || next.length > 512 || next === cursor) throw new Error('Invalid Phoenix history cursor.');
    cursor = next;
  }
  throw new Error('Phoenix history exceeded the report window budget.');
}

export async function readCompletedPhoenixPositions(
  get: (path: string) => Promise<unknown>, owner: string, startAtMs: number, endAtMs: number,
): Promise<NonNullable<PhoenixDigest['completed']>> {
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let netPnl: bigint | null = 0n;
  for (let page = 0; page < 4; page += 1) {
    const query = new URLSearchParams({ traderPdaIndex: '0', status: 'closed', limit: '100' });
    if (cursor !== undefined) query.set('cursor', cursor);
    const response = record(await get(`/v1/users/${owner}/positions?${query}`));
    if (!Array.isArray(response.data) || response.data.length > 100 || typeof response.hasMore !== 'boolean') {
      throw new Error('Invalid Phoenix positions page.');
    }
    let beforeWindow = false;
    for (const item of response.data.map(record)) {
      if (item.userPubkey !== owner || item.traderPdaIndex !== 0 || typeof item.positionId !== 'string' ||
          item.positionId.length === 0 || item.positionId.length > 256) throw new Error('Unexpected Phoenix position.');
      if (item.status !== 'closed') continue;
      if (typeof item.closedAt !== 'string') throw new Error('Closed position has no timestamp.');
      const closedAtMs = timestamp(item.closedAt);
      beforeWindow ||= closedAtMs < startAtMs;
      if (closedAtMs < startAtMs || closedAtMs >= endAtMs || ids.has(item.positionId) ||
          !validCloseKey(item.closeKey) ||
          typeof item.entrySize !== 'string' || !/^\d+(?:\.\d+)?$/u.test(item.entrySize) || !/[1-9]/u.test(item.entrySize)) continue;
      ids.add(item.positionId);
      // A partially indexed position still has a verified close, but its net result is incomplete.
      if (item.complete !== true) netPnl = null;
      if (netPnl !== null) {
        try {
          netPnl += quoteUnits(item.netPnl);
        } catch {
          netPnl = null;
        }
      }
    }
    if (!response.hasMore || beforeWindow) return { count: ids.size, netPnl };
    const next = response.nextCursor;
    if (typeof next !== 'string' || next.length > 512 || cursors.has(next)) throw new Error('Invalid Phoenix positions cursor.');
    cursors.add(next);
    cursor = next;
  }
  throw new Error('Phoenix positions exceeded the report window budget.');
}

function validCloseKey(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const key = value as Record<string, unknown>;
  return [key.slot, key.slotIndex, key.eventIndex].every((part) =>
    typeof part === 'number' && Number.isSafeInteger(part) && part >= 0);
}
