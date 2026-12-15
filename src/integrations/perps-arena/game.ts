export const ROUND_SECONDS = 30;
export const ENTRY_LIMIT = 3;
export const LEVERAGE = 50;
export const OPENING_EQUITY = '1000000000'; // micro dollars
export const RESULT_WINDOW_MS = 15_000;

/** Sign a single upcoming input window. Its fill is the following fresh PER mark. */
export function moveWindow(start: number | null, count: number, now: number): number | null {
  if (!start || count < 1 || now < start) return null;
  const tick = Math.min(ROUND_SECONDS - 2, Math.max(count, Math.floor((now - start) / 1_000) + 1));
  return tick >= count - 1 && tick <= count + 2 && now < start + (tick + 1) * 1_000 ? tick : null;
}
export type Move = 'long' | 'short' | 'reverse' | 'close';
export type RoundRequest =
  | { action: 'move'; id: string; move: Move; sequence: number; tick: number }
  | { action: 'forfeit' | 'rematch' | 'finish'; id: string };

export type GameView = {
  startsAt: number | null;
  prices: string[];
  side: 'long' | 'short' | null;
  entry: string | null;
  equity: string;
  entries: number;
  sequence: number;
  pending: Move | null;
  result: null | {
    outcome: 'win' | 'loss' | 'tie' | 'void';
    reason: 'time' | 'forfeit' | 'feed' | 'receipt';
    opponentEquity: string;
    until: number;
    requested: boolean;
    invited: boolean;
  };
};

export function isMove(value: unknown): value is Move {
  return value === 'long' || value === 'short' || value === 'reverse' || value === 'close';
}

function integer(value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function amount(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,63})$/.test(value);
}

function price(value: unknown): value is string {
  return amount(value) && value !== '0' && value.length <= 15;
}

export function isGameView(value: unknown): value is GameView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const game = value as Partial<GameView>;
  const { prices, startsAt, side, entry, entries, sequence, equity, pending, result } = game;
  if (!Array.isArray(prices) || prices.length > ROUND_SECONDS + 1 || !prices.every(price) ||
      (startsAt === null ? prices.length > 0 : !integer(startsAt)) ||
      !integer(entries, ENTRY_LIMIT) || !integer(sequence, ENTRY_LIMIT * 2) || !amount(equity) ||
      (pending !== null && !isMove(pending)) ||
      (side === null ? entry !== null : (side !== 'long' && side !== 'short') || !price(entry))) return false;
  if (result === null) return prices.length <= ROUND_SECONDS;
  return !!result && side === null && pending === null && amount(result.opponentEquity) &&
    integer(result.until) && typeof result.requested === 'boolean' && typeof result.invited === 'boolean' &&
    (result.reason === 'feed' ? result.outcome === 'void'
      : result.reason === 'receipt' ? prices.length === 0 && ['win', 'loss', 'tie'].includes(result.outcome)
      : result.reason === 'forfeit' ? result.outcome === 'win' || result.outcome === 'loss'
        : result.reason === 'time' && prices.length === ROUND_SECONDS + 1 &&
          (result.outcome === 'win' || result.outcome === 'loss' || result.outcome === 'tie'));
}
