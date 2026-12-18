import type { GameView, LiveCandle } from '@/integrations/perps-arena/game';
import type { MarketCandle } from '@/integrations/perps/phoenix/phoenixHistory';

/** Preserve the exact microdollars used to break a close tie. */
export function dollars(micros: string) {
  const raw = micros.padStart(7, '0');
  const units = raw.slice(0, -6).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = raw.slice(-6).replace(/0+$/, '').padEnd(2, '0');
  return '$' + units + '.' + cents;
}

export function signedPnl(micros: string) {
  const value = BigInt(micros);
  return (value > 0n ? '+' : value < 0n ? '−' : '') + dollars(String(value < 0n ? -value : value));
}

/** Old matches and a reconnected feed can still draw from the accepted PER price boundaries. */
export function arenaCandles(game: GameView): LiveCandle[] {
  if (game.candles?.length) return game.candles;
  const { prices, ticks, ranges, startsAt } = game;
  if (startsAt === null) return [];
  return prices.map((close, i) => {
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
}

/** Display floats are confined to the Market Details renderer. */
export function chartCandle(bar: LiveCandle): MarketCandle {
  return {
    timeMs: bar.timeMs, open: Number(bar.open) / 1e6, close: Number(bar.close) / 1e6,
    low: Number(bar.low) / 1e6, high: Number(bar.high) / 1e6,
  };
}
