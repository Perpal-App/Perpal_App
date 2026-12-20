import { ROUND_SECONDS, type LiveCandle } from '../../../src/integrations/perps-arena/game';
import type { Mark } from './arenaRound';

export type CandleTape = { candles?: LiveCandle[]; chartSlot?: number; chartAt?: number };

/** During setup only feed freshness is needed to authorize a side pick. */
export function observeFeed(tape: CandleTape, mark: Mark) {
  if ((tape.chartSlot ?? 0) >= mark.slot || (tape.chartAt ?? 0) > mark.at) return false;
  tape.chartSlot = mark.slot;
  tape.chartAt = mark.at;
  return true;
}

/** Only post-start samples belong in the display series. */
export function recordCandle(tape: CandleTape, mark: Mark) {
  if (!observeFeed(tape, mark)) return false;
  const timeMs = Math.floor(mark.at / 1_000) * 1_000;
  const candles = tape.candles ??= [];
  const last = candles.at(-1);
  const close = mark.price;
  if (last?.timeMs === timeMs) {
    last.close = close;
    if (BigInt(close) < BigInt(last.low)) last.low = close;
    if (BigInt(close) > BigInt(last.high)) last.high = close;
  } else {
    // A missing second is a break in the feed. Never invent a price across it.
    const open = last && timeMs - last.timeMs === 1_000 ? last.close : close;
    const up = BigInt(close) >= BigInt(open);
    candles.push({ timeMs, open, close, high: up ? close : open, low: up ? open : close });
    if (candles.length > ROUND_SECONDS) candles.shift();
  }
  return true;
}
