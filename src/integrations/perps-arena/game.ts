export const ROUND_SECONDS = 30;
export const SETUP_SECONDS = 30;
export const SIDE_SECONDS = 5;
export const ARENA_MARKET = 'BTC';
export type ArenaMarket = typeof ARENA_MARKET | 'SOL';
export const ENTRY_LIMIT = 3;
export const LEVERAGE = 50;
export const OPENING_EQUITY = '1000000000'; // micro dollars
export const RESULT_WINDOW_MS = 15_000;

/** Sign a single upcoming input window. Its fill is the following fresh PER mark. */
export function moveWindow(start: number | null, count: number, now: number): number | null {
  if (!start || count < 1 || now < start) return null;
  const tick = Math.min(ROUND_SECONDS - 2, Math.max(count, Math.floor((now - start) / 1_000) + 1));
  return tick >= count - 1 && tick <= count + 6 && now < start + (tick + 1) * 1_000 ? tick : null;
}

/** The signed deadline is independent of the first fresh mark after PER admission. */
export function nextMarkWindow(start: number | null, lastTick: number, now: number, latestCandle?: number) {
  if (start === null || now < start || now >= start + (ROUND_SECONDS - 1) * 1_000) return null;
  if (lastTick < 0 && (latestCandle === undefined || latestCandle < now - 3_000 || latestCandle > now + 1_000)) {
    return null;
  }
  const elapsed = Math.floor((now - start) / 1_000);
  if (lastTick >= ROUND_SECONDS - 1 || elapsed - lastTick > 3) return null;
  return Math.min(ROUND_SECONDS - 2, elapsed + 1);
}
export type Move = 'long' | 'short' | 'reverse' | 'close';
export type PaperOrder = { margin: string; leverage: number };
export type Setup = { revision: number; order: PaperOrder };
export const INITIAL_SETUP: Setup = { revision: 0, order: { margin: '250000000', leverage: 5 } };

export function openingPhase(start: number | null, now: number) {
  if (start === null || now < start - SETUP_SECONDS * 1_000) return 'waiting';
  if (now < start - SIDE_SECONDS * 1_000) return 'setup';
  return now < start ? 'side' : 'live';
}

export function sameOrder(a: PaperOrder, b: PaperOrder) {
  return a.margin === b.margin && a.leverage === b.leverage;
}
export type MarkRange = { low: string; high: string };
export type LiveCandle = MarkRange & { timeMs: number; open: string; close: string };

export function paperPnl(equity: string) {
  return String(BigInt(equity) - BigInt(OPENING_EQUITY));
}

/** First integer mark where the isolated loss reaches the full paper margin. */
export function liquidationMark(entry: string, side: 'long' | 'short', leverage: number) {
  const price = BigInt(entry);
  const step = BigInt(leverage);
  const distance = (price + step - 1n) / step;
  return String(side === 'long' ? price - distance : price + distance);
}

export function isPaperOrder(value: unknown): value is PaperOrder {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) return false;
  const { margin, leverage } = value as PaperOrder;
  return typeof margin === 'string' && /^[1-9]\d{0,19}$/.test(margin) && BigInt(margin) <= 18_446_744_073_709_551_615n &&
    Number.isInteger(leverage) && leverage >= 1 && leverage <= LEVERAGE;
}

export type RoundRequest =
  | { action: 'setup'; id: string; revision: number; order: PaperOrder }
  | { action: 'move'; id: string; move: Move; sequence: number; tick: number; order?: PaperOrder; timing?: 'next' | 'start' }
  | { action: 'forfeit' | 'rematch' | 'finish'; id: string };

export type GameView = {
  startsAt: number | null;
  /** Only the caller's terms and preselected side are exposed. */
  setup?: Setup;
  atStart?: boolean;
  market?: ArenaMarket;
  /** Both public scores use the same board revision. No opponent order details. */
  opponentPnl?: string;
  /** Warm-up and live Phoenix marks for the chart only, never for execution. */
  candles?: LiveCandle[];
  prices: string[];
  /** Missing seconds have no price. Each sample retains its actual round second. */
  ticks?: number[];
  /** Phoenix extrema between consecutive fills, for candle display only. */
  ranges?: MarkRange[];
  exposure?: PaperOrder;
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
  if (game.setup !== undefined && (!game.setup || !integer(game.setup.revision) ||
      !isPaperOrder(game.setup.order) || BigInt(game.setup.order.margin) > BigInt(OPENING_EQUITY))) return false;
  if (game.atStart !== undefined && (game.atStart !== true || !game.setup || game.side !== null ||
      (game.pending !== 'long' && game.pending !== 'short') || game.entries !== 0)) return false;
  const { prices, startsAt, side, entry, entries, sequence, equity, pending, result } = game;
  const ticks = game.ticks;
  if (game.market !== undefined && game.market !== ARENA_MARKET && game.market !== 'SOL') return false;
  if (game.opponentPnl !== undefined && (typeof game.opponentPnl !== 'string' ||
      !/^(0|-?[1-9]\d{0,63})$/.test(game.opponentPnl) || BigInt(game.opponentPnl) < -BigInt(OPENING_EQUITY))) return false;
  const bars = game.candles;
  if (bars !== undefined && (!Array.isArray(bars) || bars.length > ROUND_SECONDS ||
      bars.some((bar, i) => !bar || !integer(bar.timeMs) || bar.timeMs % 1_000 !== 0 ||
        (i > 0 && bar.timeMs <= bars[i - 1]!.timeMs) || ![bar.open, bar.high, bar.low, bar.close].every(price) ||
        [bar.open, bar.close].some(v => BigInt(v) < BigInt(bar.low) || BigInt(v) > BigInt(bar.high))))) return false;
  if (!Array.isArray(prices) || prices.length > ROUND_SECONDS + 1 || !prices.every(price)) return false;
  const ranges = game.ranges;
  if (ranges !== undefined && (!Array.isArray(ranges) || ranges.length !== prices.length ||
      ranges.some((range, i) => !range || !price(range.low) || !price(range.high) ||
        BigInt(range.low) > BigInt(prices[i]!) || BigInt(range.high) < BigInt(prices[i]!)))) return false;
  if (ticks !== undefined && (!Array.isArray(ticks) || ticks.length !== prices?.length ||
      ticks.some((tick, i) => !integer(tick, ROUND_SECONDS) || (i > 0 && tick <= ticks[i - 1]!)))) return false;
  if (game.exposure !== undefined && (!side || !isPaperOrder(game.exposure))) return false;
  if ((startsAt === null ? prices.length > 0 : !integer(startsAt)) ||
      !integer(entries, ENTRY_LIMIT) || !integer(sequence, ENTRY_LIMIT * 2) || !amount(equity) ||
      (pending !== null && !isMove(pending)) ||
      (side === null ? entry !== null : (side !== 'long' && side !== 'short') || !price(entry))) return false;
  const lastTick = ticks?.at(-1) ?? prices.length - 1;
  if (result === null) return lastTick < ROUND_SECONDS;
  return !!result && side === null && pending === null && amount(result.opponentEquity) &&
    integer(result.until) && typeof result.requested === 'boolean' && typeof result.invited === 'boolean' &&
    (result.reason === 'feed' ? result.outcome === 'void'
      : result.reason === 'receipt' ? prices.length === 0 && ['win', 'loss', 'tie'].includes(result.outcome)
      : result.reason === 'forfeit' ? result.outcome === 'win' || result.outcome === 'loss'
        : result.reason === 'time' && lastTick === ROUND_SECONDS &&
          (result.outcome === 'win' || result.outcome === 'loss' || result.outcome === 'tie'));
}
