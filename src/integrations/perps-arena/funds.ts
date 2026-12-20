export type Participant = { wallet: string; key: string };
export type Pair = [Participant, Participant];
export type StakeGap = { missingUsdc: string; missingLamports: string };
export type StakeReadiness = StakeGap & { opponentReady: boolean };
export type Quote = {
  pair: Pair;
  blockhash: string;
  height: number;
  expires: number;
  index: 0 | 1;
};
export type Funding = {
  reviewed: boolean;
  renewed?: boolean;
  readiness?: StakeReadiness | null;
  phase: 'preparing' | 'review' | 'broadcast' | 'delegating' | 'playing' | 'result' |
    'settling' | 'refresh' | 'paid' | 'failed';
  quote: Quote | null;
  moveHash: string | null;
  payout: string | null;
  slot: number | null;
  usdc: string | null;
  lamports: string | null;
  cost: string | null;
  issue: string | null;
};
export type Approval = { signature: string; blockhash: string };
export type FundingAction =
  | { action: 'fund'; id: string; revision: number; approval: Approval }
  | { action: 'dismiss' | 'retry'; id: string };

export const FEE_CAP = 15_000_000;
export const stakeReserve = (index: 0 | 1) => index === 0 ? FEE_CAP : FEE_CAP / 2;
export const hasShortfall = (gap: StakeGap) => gap.missingUsdc !== '0' || gap.missingLamports !== '0';

export function stakeGap(stake: string, index: 0 | 1, usdc: bigint, lamports: bigint): StakeGap {
  const missing = (value: bigint) => value > 0n ? String(value) : '0';
  return {
    missingUsdc: missing(stakeUnits(stake) - usdc),
    missingLamports: missing(BigInt(stakeReserve(index)) - lamports),
  };
}
export const FUNDING_FEE = 10_000;
export const SETTLEMENT_FEE = 5_000;
// Magic Action payouts can land in a v1 transaction. Both recovery and history
// need the compiled instructions, including legacy and v0 receipts.
export const ARENA_RECEIPT_QUERY = {
  commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 1,
} as const;
export const validKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);

export function participant(value: unknown): value is Participant {
  if (!value || typeof value !== 'object') return false;
  const p = value as Participant;
  return validKey(p.wallet) && validKey(p.key) && p.wallet !== p.key;
}

export function approval(value: unknown): value is Approval {
  if (!value || typeof value !== 'object') return false;
  const a = value as Approval;
  return validKey(a.blockhash) && typeof a.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(a.signature);
}

function amount(v: unknown) {
  return v === null || (typeof v === 'string' && /^\d{1,20}$/.test(v));
}

export function isFunding(value: unknown): value is Funding {
  if (!value || typeof value !== 'object') return false;
  const f = value as Funding;
  const q = f.quote;
  if (f.renewed !== undefined && typeof f.renewed !== 'boolean') return false;
  const readiness = f.readiness;
  if (readiness != null && (f.phase !== 'review' || typeof readiness.opponentReady !== 'boolean' ||
      ![readiness.missingUsdc, readiness.missingLamports].every(v =>
        typeof v === 'string' && /^(0|[1-9]\d{0,19})$/.test(v)))) return false;
  if (typeof f.reviewed !== 'boolean' || !['preparing','review','broadcast','delegating','playing','result','settling','refresh','paid','failed']
    .includes(f.phase) || (f.issue !== null && (typeof f.issue !== 'string' || f.issue.length > 160)) ||
    (f.moveHash !== null && !validKey(f.moveHash)) || ![f.payout, f.usdc, f.lamports, f.cost].every(amount) ||
    (f.slot !== null && (!Number.isSafeInteger(f.slot) || f.slot < 1))) return false;
  if (f.phase === 'paid' && (!f.slot || !f.usdc || !f.lamports || !f.payout || !f.cost)) return false;
  if (q === null) return f.phase !== 'review';
  return !!q && Array.isArray(q.pair) && q.pair.length === 2 && q.pair.every(participant) &&
    q.pair[0].key !== q.pair[1].key && q.pair[0].wallet !== q.pair[1].wallet &&
    (q.index === 0 || q.index === 1) && validKey(q.blockhash) &&
    Number.isSafeInteger(q.height) && Number.isSafeInteger(q.expires);
}

export function stakeUnits(stake: string) {
  const [whole, fraction = ''] = stake.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

export function decimal(value: string, digits = 6) {
  const units = value.padStart(digits + 1, '0');
  const fraction = units.slice(-digits).replace(/0+$/, '');
  return units.slice(0, -digits) + (fraction ? '.' + fraction : '');
}
