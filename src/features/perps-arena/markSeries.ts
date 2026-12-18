import { ROUND_SECONDS, type MarkRange } from '@/integrations/perps-arena/game';

export type PlotPoint = { tick: number; x: number; y: number; adjacent: boolean; top: number; bottom: number };

/** Magnitudes are converted to pixels only here, never for fills or scoring. */
export function markSeries(
  prices: string[], ticks: number[] | undefined, width: number, height: number, pad: number, ranges?: MarkRange[],
) {
  const values = prices.map(Number);
  const low = Math.min(...values, ...(ranges ?? []).map(r => Number(r.low)));
  const high = Math.max(...values, ...(ranges ?? []).map(r => Number(r.high)));
  // Keep the first one-tick move from stretching across the full chart.
  const range = Math.max(high - low, high / 1_000, 1);
  const middle = (low + high) / 2;
  const y = (value: number) => height / 2 - (value - middle) * (height - 2 * pad) / range;
  const points: PlotPoint[] = values.map((value, i) => {
    const tick = ticks?.[i] ?? i;
    return {
      tick, adjacent: i > 0 && tick === (ticks?.[i - 1] ?? i - 1) + 1,
      x: pad + tick * (width - 2 * pad) / ROUND_SECONDS,
      y: y(value), top: y(Number(ranges?.[i]?.high ?? value)), bottom: y(Number(ranges?.[i]?.low ?? value)),
    };
  });
  return { low, high, points };
}

/** Each candle spans two adjacent one-second observations. Never bridge a missing sample. */
export function markBars(points: PlotPoint[]) {
  return points.map((close, i) => {
    const open = close.adjacent ? points[i - 1]! : close;
    return {
      tick: close.tick, x: close.x, y: Math.min(open.y, close.y),
      top: Math.min(open.y, close.top), bottom: Math.max(open.y, close.bottom),
      height: Math.abs(close.y - open.y),
      change: Math.sign(open.y - close.y),
    };
  });
}
