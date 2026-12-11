import type { CandleGeometry } from '@/features/trade/components/chart/chartSeries';

/**
 * The chart's zoom, all on the UI thread. Geometry is laid out once per update in base pixels (the
 * chart unzoomed); a pinch only changes `zoom` and `shift`, and these worklets map base x positions to
 * the screen and rebuild the visible paths from them each frame. Nothing re-renders in React while the
 * reader zooms, and no data is fetched: every timeframe zooms the same way, over what it already shows.
 *
 * A base x maps to `left + (x - left) * zoom - shift`. `shift` runs from 0 (the range's start at the
 * left edge) to `plotWidth * (zoom - 1)` (its live end at the right edge).
 */
export const ZOOM_MAX = 8;
/** How far a pinch can squeeze past 1× before it springs back: a rubber band, as on iOS. */
export const ZOOM_OVERSHOOT = 0.85;
/** The widest a candle body grows to, however far in the reader zooms. */
const CANDLE_MAX = 18;
const CANDLE_MIN = 1.5;
/** Points this far past each edge are still drawn, so a curve leaving the edge never ends short. */
const BLEED = 24;

export function viewX(x: number, left: number, zoom: number, shift: number): number {
  'worklet';
  return left + (x - left) * zoom - shift;
}

/** The base x under a screen x, for the scrubber and the pinch's anchor. */
export function baseX(x: number, left: number, zoom: number, shift: number): number {
  'worklet';
  return left + (x - left + shift) / zoom;
}

/** Keeps the pan inside the range: no empty canvas past either end. */
export function clampShift(shift: number, zoom: number, plotWidth: number): number {
  'worklet';
  return Math.min(Math.max(shift, 0), Math.max(plotWidth * (zoom - 1), 0));
}

/** The first and last indices worth drawing at this view, by binary search over sorted base xs. */
function visible(xs: readonly number[], from: number, to: number): readonly [number, number] {
  'worklet';
  const count = xs.length;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((xs[mid] as number) < from) lo = mid + 1;
    else hi = mid;
  }
  const first = Math.max(lo - 1, 0);
  lo = first;
  hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((xs[mid] as number) > to) hi = mid - 1;
    else lo = mid;
  }
  return [first, Math.min(lo + 1, count - 1)];
}

export type ZoomFrame = {
  readonly left: number;
  readonly right: number;
  readonly zoom: number;
  readonly shift: number;
};

/**
 * The smooth line through the visible points. Control heights are zoom-invariant (`ChartSeries.c1ys`),
 * so only the x positions are mapped.
 */
export function linePathAt(
  xs: readonly number[],
  ys: readonly number[],
  c1ys: readonly number[],
  c2ys: readonly number[],
  frame: ZoomFrame,
): { readonly line: string; readonly firstX: number; readonly lastX: number } {
  'worklet';
  const { left, right, zoom, shift } = frame;
  if (xs.length < 2) return { line: '', firstX: 0, lastX: 0 };
  const [first, last] = visible(xs, baseX(left - BLEED, left, zoom, shift), baseX(right + BLEED, left, zoom, shift));
  let ax = viewX(xs[first] as number, left, zoom, shift);
  const firstX = ax;
  let line = `M${ax.toFixed(1)},${(ys[first] as number).toFixed(1)}`;
  for (let index = first; index < last; index += 1) {
    const bx = viewX(xs[index + 1] as number, left, zoom, shift);
    const third = (bx - ax) / 3;
    line += `C${(ax + third).toFixed(1)},${(c1ys[index] as number).toFixed(1)} ${(bx - third).toFixed(1)},${(c2ys[index] as number).toFixed(1)} ${bx.toFixed(1)},${(ys[index + 1] as number).toFixed(1)}`;
    ax = bx;
  }
  return { line, firstX, lastX: ax };
}

/** The candles in view as four batched paths. Bodies widen with the zoom; wicks keep their weight. */
export function candlePathsAt(candles: CandleGeometry, frame: ZoomFrame) {
  'worklet';
  const { left, right, zoom, shift } = frame;
  const { xs } = candles;
  let upBodies = '';
  let upWicks = '';
  let downBodies = '';
  let downWicks = '';
  if (xs.length === 0) return { upBodies, upWicks, downBodies, downWicks };
  const width = Math.min(Math.max(candles.bodyWidth * zoom, CANDLE_MIN), CANDLE_MAX);
  const half = width / 2;
  const [first, last] = visible(xs, baseX(left - BLEED, left, zoom, shift), baseX(right + BLEED, left, zoom, shift));
  for (let index = first; index <= last; index += 1) {
    const x = viewX(xs[index] as number, left, zoom, shift);
    const body = `M${(x - half).toFixed(1)},${(candles.bodyTops[index] as number).toFixed(1)}h${width.toFixed(1)}v${(candles.bodyHeights[index] as number).toFixed(1)}h${(-width).toFixed(1)}Z`;
    const wick = `M${x.toFixed(1)},${(candles.wickTops[index] as number).toFixed(1)}V${(candles.wickBottoms[index] as number).toFixed(1)}`;
    if (candles.up[index] === 1) {
      upBodies += body;
      upWicks += wick;
    } else {
      downBodies += body;
      downWicks += wick;
    }
  }
  return { upBodies, upWicks, downBodies, downWicks };
}
