import {
  ARENA_MARKET, ENTRY_LIMIT, LEVERAGE, OPENING_EQUITY, RESULT_WINDOW_MS, ROUND_SECONDS, SETUP_SECONDS, paperPnl,
  INITIAL_SETUP, isPaperOrder, type GameView, type Move, type PaperOrder, type RoundRequest, type Setup,
} from '../../../src/integrations/perps-arena/game';
import { recordCandle, type CandleTape } from './arenaCandles';
import { canLockSide, saveSetup } from './arenaSetup';

export type Mark = { price: string; slot: number; at: number };
export type Player = 'host' | 'guest';
type Position = {
  setup?: Setup;
  side: 'long' | 'short' | null;
  entry: string | null;
  balance: string;
  entries: number;
  sequence: number;
  pending: Move | null;
  exposure?: PaperOrder;
  rematch: boolean;
};
export type Round = CandleTape & {
  recording: boolean;
  host: Position;
  guest: Position;
  deadline: number;
  startsAt: number | null;
  prices: string[];
  lastSlot: number;
  result: {
    winner: Player | null;
    reason: 'time' | 'forfeit' | 'feed';
    until: number;
  } | null;
};

const position = (): Position => ({
  balance: OPENING_EQUITY, entries: 0, side: null, entry: null, pending: null, sequence: 0, rematch: false,
});
export function newRound(now: number, recording = false): Round {
  return {
    recording,
    host: position(), guest: position(), prices: [], startsAt: null, deadline: now + 10_000,
    lastSlot: 0, result: null,
  };
}

function equity(player: Position, price: string | undefined): string {
  if (!price || !player.entry || !player.side) return player.balance;
  const entry = BigInt(player.entry);
  const amount = BigInt(player.balance);
  const change = (BigInt(price) - entry) * (player.side === 'long' ? 1n : -1n);
  const margin = BigInt(player.exposure?.margin ?? player.balance);
  const pnl = margin * BigInt(player.exposure?.leverage ?? LEVERAGE) * change / entry;
  return String(amount + (pnl < -margin ? -margin : pnl));
}

function close(player: Position, price: string | undefined) {
  player.balance = equity(player, price);
  player.entry = null;
  player.side = null;
  player.pending = null;
  delete player.exposure;
}

function apply(player: Position, price: string) {
  const move = player.pending;
  const previous = player.side;
  const risk = player.exposure;
  const floor = BigInt(player.balance) - BigInt(risk?.margin ?? player.balance);
  const liquidated = previous && BigInt(equity(player, price)) <= floor;
  if (!move && !liquidated) return;
  close(player, price);
  if (!move || liquidated || move === 'close' || player.balance === '0') return;
  if (risk) player.exposure = {
    leverage: risk.leverage,
    margin: BigInt(risk.margin) > BigInt(player.balance) ? player.balance : risk.margin,
  };
  player.side = move === 'reverse' ? (previous === 'long' ? 'short' : 'long') : move;
  player.entry = price;
  player.entries++;
}

function end(round: Round, reason: 'time' | 'feed' | 'forfeit', now: number, forfeited?: Player) {
  const price = round.prices[round.prices.length - 1];
  close(round.host, price);
  close(round.guest, price);
  const difference = BigInt(round.host.balance) - BigInt(round.guest.balance);
  const winner = forfeited ? (forfeited === 'host' ? 'guest' : 'host')
    : reason === 'feed' || difference === 0n ? null : difference > 0n ? 'host' : 'guest';
  round.result = { winner, reason, until: now + RESULT_WINDOW_MS };
}

export function advance(round: Round, now: number, mark?: Mark): boolean {
  if (round.result) return false;
  if (now >= round.deadline) {
    end(round, 'feed', now);
    return true;
  }
  if (!mark || mark.slot <= round.lastSlot || mark.at > now + 1_000 || mark.at < now - 3_000) return false;
  if (round.startsAt === null) {
    recordCandle(round, mark);
    round.startsAt = now + SETUP_SECONDS * 1_000;
    round.deadline = round.startsAt + 1_750;
    round.lastSlot = mark.slot;
    return true;
  }
  // A delayed frame can fill only one tick. Never backfill a missing price.
  const tick = round.prices.length;
  const due = round.startsAt + tick * 1_000;
  if (now < round.startsAt && mark.at >= round.startsAt) return false;
  if (now < due || mark.at < due) return recordCandle(round, mark);
  if (!recordCandle(round, mark)) return false;
  round.prices.push(mark.price);
  round.lastSlot = mark.slot;
  round.deadline = due + 2_750;
  if (tick === ROUND_SECONDS) {
    end(round, 'time', now);
  } else {
    apply(round.host, mark.price);
    apply(round.guest, mark.price);
  }
  return true;
}

export function play(round: Round, who: Player, request: RoundRequest, now: number) {
  const player = round[who];
  if (request.action === 'finish' || request.action === 'rematch') {
    if (!round.result) return 'arena_round_changed';
    if (request.action === 'finish') {
      round.result.until = Math.min(now, round.result.until);
      return 'dismiss';
    }
    if (now >= round.result.until || round.result.reason === 'feed') return 'arena_round_changed';
    player.rematch = true;
    return round.host.rematch && round.guest.rematch ? 'restart' : 'update';
  }
  if (round.result) return 'arena_round_changed';
  if (request.action === 'setup') {
    const next = saveSetup(player.setup, request, round.startsAt, now);
    if (!next || player.pending || player.sequence) return 'arena_setup_locked';
    player.setup = next;
    return 'update';
  }
  if (request.action === 'forfeit') {
    end(round, 'forfeit', now, who);
    return 'update';
  }
  if (request.action !== 'move') return 'arena_round_changed';
  const { move, sequence, tick } = request;
  if (request.timing === 'start') {
    if (player.pending || player.sequence || round.prices.length ||
        !canLockSide(player.setup, request, round.startsAt, now, round.chartAt)) return 'arena_side_missed';
    player.exposure = (player.setup ?? INITIAL_SETUP).order;
    player.sequence++;
    player.pending = move;
    return 'update';
  }
  // Reject delayed packets even when the feed itself is running behind.
  if (round.startsAt === null || !round.prices.length || tick !== round.prices.length - 1 ||
      tick >= ROUND_SECONDS - 1 || now >= round.startsAt + (tick + 1) * 1_000 ||
      player.pending || sequence !== player.sequence || player.balance === '0' ||
      (move !== 'close' && player.entries >= ENTRY_LIMIT) ||
      Boolean(player.side) !== (move === 'close' || move === 'reverse')) return 'arena_move_rejected';
  if (request.order) {
    if (player.side || !isPaperOrder(request.order) ||
        BigInt(request.order.margin) > BigInt(player.balance)) return 'arena_move_rejected';
    player.exposure = request.order;
  }
  player.sequence++;
  player.pending = move;
  return 'update';
}

export function viewRound(round: Round, who: Player): GameView {
  const player = round[who];
  const other = who === 'host' ? round.guest : round.host;
  const { result, startsAt, prices } = round;
  return {
    startsAt, prices, side: player.side, entry: player.entry, entries: player.entries,
    ...(!result && (!prices.length || player.setup) ? { setup: player.setup ?? INITIAL_SETUP } : {}),
    ...(!prices.length && player.pending ? { atStart: true } : {}),
    market: ARENA_MARKET, opponentPnl: paperPnl(equity(other, prices.at(-1))),
    ...(!result && round.candles ? { candles: round.candles } : {}),
    ...(player.side && player.exposure ? { exposure: player.exposure } : {}),
    equity: equity(player, prices[prices.length - 1]), sequence: player.sequence, pending: player.pending,
    result: result && {
      reason: result.reason, until: result.until, requested: player.rematch, invited: other.rematch,
      opponentEquity: other.balance,
      outcome: result.reason === 'feed' ? 'void' : !result.winner ? 'tie' : result.winner === who ? 'win' : 'loss',
    },
  };
}
