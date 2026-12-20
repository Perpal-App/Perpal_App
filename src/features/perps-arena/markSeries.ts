import type { GameView, LiveCandle } from '@/integrations/perps-arena/game';
import type { MarketCandle } from '@/integrations/perps/phoenix/phoenixHistory';

/**
 * Microdollars as whole cents, rounded half away from zero: the one rounding every Arena dollar figure is
 * shown with. The exact microdollars stay the source of truth (a close tie is still decided by them).
 */
export function pnlCents(micros: string): bigint {
  const value = BigInt(micros);
  const size = value < 0n ? -value : value;
  const cents = (size + 5_000n) / 10_000n;
  return value < 0n ? -cents : cents;
}

/**
 * A non-negative amount in base units of `digits` decimals, to two decimals rounded half up: the network cost
 * in lamports (`1528260`, 9) is `0.00`. `trim` drops trailing zeros for whole token amounts (`2`, `1.5`).
 */
export function twoDecimals(units: string, digits: number, trim = false) {
  const scale = 10n ** BigInt(digits - 2);
  const hundredths = (BigInt(units) + scale / 2n) / scale;
  const whole = String(hundredths / 100n);
  const part = String(hundredths % 100n).padStart(2, '0');
  const shown = trim ? part.replace(/0+$/, '') : part;
  return shown ? `${whole}.${shown}` : whole;
}

/**
 * A small non-negative amount with only as many decimals as it takes to show it: two significant digits once
 * past the leading zeros, rounded half up, trailing zeros dropped (`1528260` lamports, 9 → `0.0015`). One or
 * more whole units keeps two decimals (`1.25`). Never a `<` or `>` bound.
 */
export function shortAmount(units: string, digits: number) {
  const value = BigInt(units);
  const padded = units.padStart(digits + 1, '0');
  if (value === 0n || padded.slice(0, -digits).replace(/^0+/, '') !== '') return twoDecimals(units, digits, true);
  const first = padded.slice(-digits).search(/[1-9]/);
  const places = Math.min(digits, Math.max(2, first + 2));
  const scale = 10n ** BigInt(digits - places);
  const rounded = String((value + scale / 2n) / scale).padStart(places + 1, '0');
  const fraction = rounded.slice(-places).replace(/0+$/, '');
  const whole = rounded.slice(0, -places);
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A dollar figure from microdollars, always two decimals (`$1,000.00`, `$1.12`). */
export function dollars(micros: string) {
  const cents = pnlCents(micros);
  const size = cents < 0n ? -cents : cents;
  const units = String(size / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (cents < 0n ? '−' : '') + '$' + units + '.' + String(size % 100n).padStart(2, '0');
}

/** A PnL with its sign (`+$1.12`, `−$0.77`); one that rounds to zero cents is `$0.00`, unsigned. */
export function signedPnl(micros: string) {
  const cents = pnlCents(micros);
  const size = cents < 0n ? -cents : cents;
  return (cents > 0n ? '+' : cents < 0n ? '−' : '') + dollars(String(size * 10_000n));
}

/** Old matches and a reconnected feed can still draw from the accepted PER price boundaries. */
export function arenaCandles(game: GameView): LiveCandle[] {
  const { prices, ticks, ranges, startsAt } = game;
  if (startsAt === null) return [];
  // Older gateway snapshots can contain setup history. Never let it set the
  // chart origin, even for a reconnect or when the opening second was missed.
  const openingAt = startsAt + (ticks?.[0] ?? 0) * 1_000;
  const bars = game.candles?.filter(bar => bar.timeMs >= openingAt);
  if (bars?.length && !prices.length) return bars;
  const confirmed = prices.map((close, i) => {
    const tick = ticks?.[i] ?? i;
    const adjacent = i > 0 && (ticks?.[i - 1] ?? i - 1) === tick - 1;
    const open = adjacent ? prices[i - 1]! : close;
    const up = BigInt(close) >= BigInt(open);
    return {
      open, close, timeMs: startsAt + tick * 1_000,
      low: ranges?.[i]?.low ?? (up ? open : close),
      high: ranges?.[i]?.high ?? (up ? close : open),
    };
  });
  if (!bars?.length) return confirmed;
  // The initial entry is the common PER mark. Later display quotes may still
  // advance within their second while a board update is in flight.
  const first = confirmed[0]!;
  return [first, ...confirmed.slice(1).filter(bar => bar.timeMs < bars[0]!.timeMs),
    ...bars.filter(bar => bar.timeMs > first.timeMs)];
}

/** Display floats are confined to the Market Details renderer. */
export function chartCandle(bar: LiveCandle): MarketCandle {
  return {
    timeMs: bar.timeMs, open: Number(bar.open) / 1e6, close: Number(bar.close) / 1e6,
    low: Number(bar.low) / 1e6, high: Number(bar.high) / 1e6,
  };
}
