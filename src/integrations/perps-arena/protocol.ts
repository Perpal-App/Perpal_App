import { isGameView, isMove, isPaperOrder, ROUND_SECONDS, type GameView, type RoundRequest } from './game';
import { approval, isFunding, type Funding, type FundingAction } from './funds';

export type ArenaNetwork = 'devnet' | 'mainnet';
export function isArenaNetwork(value: unknown): value is ArenaNetwork {
  return value === 'devnet' || value === 'mainnet';
}

/** Shared by the gateway and app. Stakes are exact display decimals over the wire. */
export const ARENA_PATH = '/v1/perps-arena/lobby';
export const ARENA_OPERATION = 'perps_arena.lobby';
export const ARENA_TIERS = ['1', '2', '5', '10'] as const;
export const ARENA_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ARENA_CODE_LENGTH = 8;
export type Tier = typeof ARENA_TIERS[number];

export type ArenaRequest =
  | { action: 'status' }
  | { action: 'queue'; stakes: Tier[] }
  | { action: 'create'; stake: string }
  | { action: 'join'; code: string }
  | { action: 'leave' | 'renew'; id: string }
  | { action: 'counter'; id: string; revision: number; stake: string }
  | { action: 'ready'; id: string; revision: number }
  | FundingAction
  | RoundRequest;

type Reservation = { id: string; expiresAt: number; funding?: Funding };
export type ArenaSeat = Reservation & (
  | { phase: 'searching'; stakes: Tier[] }
  | { phase: 'inviting'; code: string; stake: string }
  | { phase: 'game'; stake: string; game: GameView; record: 'paper' | 'pending' | 'confirmed' }
  | {
      phase: 'paired';
      mode: 'quick' | 'private';
      stake: string;
      revision: number;
      agreed: boolean;
      opponentAgreed: boolean;
    }
);

export type ArenaLobby = {
  network: ArenaNetwork;
  now: number;
  waiting: Record<Tier, number>;
  seat: ArenaSeat | null;
};

export function arenaStake(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[1-9]\d{0,12}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const units = BigInt(whole + fraction.padEnd(6, '0'));
  // Both stakes together must fit a single SPL token amount.
  if (units * 2n > 18_446_744_073_709_551_615n) return null;
  const digits = fraction.replace(/0+$/, '');
  return digits ? `${whole}.${digits}` : whole!;
}

export function arenaPot(stake: string): string {
  const [whole, fraction = ''] = stake.split('.');
  const units = 2n * BigInt(whole + fraction.padEnd(6, '0'));
  const decimal = (units % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return String(units / 1_000_000n) + (decimal ? '.' + decimal : '');
}

export function validArenaCode(value: unknown): value is string {
  return typeof value === 'string' && value.length === ARENA_CODE_LENGTH &&
    [...value].every((letter) => ARENA_CODE_ALPHABET.includes(letter));
}

export function isArenaId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function tiers(input: unknown): Tier[] | null {
  if (!Array.isArray(input) || !input.length || input.length > ARENA_TIERS.length) return null;
  const result = ARENA_TIERS.filter((tier) => input.includes(tier));
  return result.length === input.length ? result : null;
}

export function parseArenaRequest(value: unknown): ArenaRequest | null {
  const data = object(value);
  if (!data) return null;
  const { action, id, revision, code } = data;
  const fields = Object.keys(data).length;
  if (action === 'status' && fields === 1) return { action };
  if (action === 'queue' && fields === 2) {
    const stakes = tiers(data.stakes);
    return stakes ? { action, stakes } : null;
  }
  if (action === 'join' && fields === 2 && validArenaCode(code)) return { action, code };
  const stake = arenaStake(data.stake);
  if (action === 'create' && fields === 2 && stake) return { action, stake };
  if (!isArenaId(id)) return null;
  if ((action === 'dismiss' || action === 'retry') && fields === 2) return { action, id };
  if (action === 'fund' && fields === 4 && natural(revision) && approval(data.approval)) {
    return { action, id, revision, approval: data.approval };
  }
  if ((action === 'leave' || action === 'renew') && fields === 2) return { action, id };
  if ((action === 'forfeit' || action === 'rematch' || action === 'finish') && fields === 2) return { action, id };
  if (action === 'setup' && fields === 4 && natural(revision) && isPaperOrder(data.order)) {
    return { action, id, revision, order: data.order };
  }
  if (action === 'move' && isMove(data.move) && natural(data.sequence) &&
      natural(data.tick) && data.tick < ROUND_SECONDS - 1) {
    if (data.timing === 'start') {
      if (fields !== 7 || data.sequence !== 0 || data.tick !== 0 ||
          (data.move !== 'long' && data.move !== 'short') || !isPaperOrder(data.order)) return null;
      return { action, id, move: data.move, sequence: 0, tick: 0, timing: 'start', order: data.order };
    }
    const next = data.timing === 'next';
    const move = { action, id, move: data.move, sequence: data.sequence, tick: data.tick,
      ...(next ? { timing: 'next' as const } : {}) } as const;
    const expected = next ? 6 : 5;
    if (fields === expected && (!next || move.move === 'close' || move.move === 'reverse')) return move;
    if (fields === expected + 1 && (move.move === 'long' || move.move === 'short') && isPaperOrder(data.order)) {
      return { ...move, order: data.order };
    }
    return null;
  }
  if (!natural(revision)) return null;
  if (action === 'ready' && fields === 3) return { action, id, revision };
  if (action === 'counter' && fields === 4 && stake) return { action, id, revision, stake };
  return null;
}

function parseSeat(input: unknown, now: number): ArenaSeat | null {
  const seat = object(input);
  if (!seat || !isArenaId(seat.id) || !natural(seat.expiresAt) || seat.expiresAt <= now) return null;
  const { phase, id, expiresAt, mode, revision, agreed, opponentAgreed, code } = seat;
  if (phase === 'searching') {
    const stakes = tiers(seat.stakes);
    return stakes ? { phase, id, expiresAt, stakes } : null;
  }
  const stake = arenaStake(seat.stake);
  if (!stake || stake !== seat.stake) return null;
  if (phase === 'game' && isGameView(seat.game) &&
      (seat.record === 'paper' || seat.record === 'pending' || seat.record === 'confirmed')) {
    return { phase, id, expiresAt, stake, game: seat.game, record: seat.record };
  }
  if (phase === 'inviting' && validArenaCode(code)) return { phase, id, expiresAt, code, stake };
  if (phase !== 'paired' || (mode !== 'quick' && mode !== 'private') || !natural(revision) ||
      typeof agreed !== 'boolean' || typeof opponentAgreed !== 'boolean' ||
      (mode === 'quick' && !ARENA_TIERS.some((tier) => tier === stake))) return null;
  return { phase, id, expiresAt, mode, stake, revision, agreed, opponentAgreed };
}

export function parseArenaLobby(value: unknown): ArenaLobby | null {
  const data = object(value);
  const counts = object(data?.waiting);
  if (!data || !natural(data.now) || !counts || !isArenaNetwork(data.network)) return null;
  const waiting = {} as Record<Tier, number>;
  for (const tier of ARENA_TIERS) {
    const count = counts[tier];
    if (!natural(count)) return null;
    waiting[tier] = count;
  }
  const seat = parseSeat(data.seat, data.now);
  const funding = object(data.seat)?.funding;
  if (funding !== undefined) {
    if (!seat || !isFunding(funding) || data.network !== 'devnet') return null;
    seat.funding = funding;
  }
  if (!seat && data.seat !== null) return null;
  return { now: data.now, network: data.network, waiting, seat };
}
