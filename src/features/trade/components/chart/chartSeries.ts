import type { LiveTick } from '@/features/trade/hooks/useLiveMarkPrice';
import type { MarketCandle, MarketTimeframe } from '@/integrations/perps/phoenix/phoenixHistory';

export type ChartRange = 'LIVE' | '1D' | '1W' | '1M' | '3M' | 'ALL';
export type ChartMode = 'line' | 'candle';

/**
 * The ranges a reader picks, each a candle interval and how many of its latest candles make the span.
 * `LIVE` is the last half hour of minute candles with the streamed marks appended after them.
 */
export const CHART_RANGES: readonly {
  readonly id: ChartRange;
  readonly timeframe: MarketTimeframe;
  readonly count: number;
}[] = [
  { id: 'LIVE', timeframe: '1m', count: 30 },
  { id: '1D', timeframe: '15m', count: 96 },
  { id: '1W', timeframe: '1h', count: 168 },
  { id: '1M', timeframe: '4h', count: 180 },
  { id: '3M', timeframe: '1d', count: 90 },
  { id: 'ALL', timeframe: '1w', count: 300 },
];

export type ChartInsets = { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
type Level = { readonly y: number; readonly label: string };
/**
 * The candles as parallel arrays in base pixels (the chart unzoomed). The UI thread draws them into
 * four batched paths (up and down bodies and wicks) for whatever zoom and pan the reader has set.
 */
export type CandleGeometry = {
  readonly xs: readonly number[];
  readonly bodyTops: readonly number[];
  readonly bodyHeights: readonly number[];
  readonly wickTops: readonly number[];
  readonly wickBottoms: readonly number[];
  readonly up: readonly number[];
  /** A body's width at zoom 1, before the cap: it widens with the zoom, up to `CANDLE_MAX`. */
  readonly bodyWidth: number;
};

/**
 * One range's line, laid out for a canvas: everything the chart draws and the scrubber reads, built
 * once per update on the JS thread so the UI thread only indexes arrays.
 */
export type ChartSeries = {
  /** Range and canvas: a new one animates, a live update of the same one redraws in place. */
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly mode: ChartMode;
  /**
   * The smooth line's control heights per segment (monotone cubic). They do not change with the zoom:
   * the tangent's slope falls by the zoom exactly as the control's run grows by it, so the UI thread
   * only maps x positions when the reader pinches.
   */
  readonly c1ys: readonly number[];
  readonly c2ys: readonly number[];
  /** Candle mode only. */
  readonly candles: CandleGeometry;
  /** The plot's left and right edges and its floor, in canvas pixels. */
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly floor: number;
  readonly up: boolean;
  /** The live end: where the dot, the dashed price line, and its pill sit. */
  readonly lastX: number;
  readonly lastY: number;
  readonly lastLabel: string;
  /** Price scale of a rolling line, for keeping prior marks steady during a rescale. */
  readonly scale?: { readonly middle: number; readonly perPixel: number };
  /** Price labels down the right edge. */
  readonly levels: readonly Level[];
  /** Per point, for the readout while scrubbing. */
  readonly prices: readonly string[];
  readonly times: readonly string[];
  readonly changes: readonly string[];
  readonly rising: readonly number[];
  /** The readout at rest: the range's move from its first point to the live price. */
  readonly change: string;
};

const LEVELS = 4;
/** The least of the price the 1-second line shows top to bottom: 0.05%, about $22 on BTC at $44,000. */
const SECONDS_MIN_SPAN = 0.0005;

/**
 * Lays one range out on a canvas, by time. The live mark ends every range; on `LIVE` the streamed
 * marks after the last minute candle extend the line as they arrive. Prices are display floats from
 * the candle feed and the stream; the chart never feeds an order.
 */
export function buildChartSeries(input: {
  readonly candles: readonly MarketCandle[];
  readonly fixedSeconds?: boolean;
  readonly mode: ChartMode;
  readonly range: ChartRange;
  readonly live: number | null;
  readonly ticks: readonly LiveTick[];
  readonly liveAt: number;
  readonly width: number;
  readonly height: number;
  readonly insets: ChartInsets;
}): ChartSeries | null {
  const definition = CHART_RANGES.find((range) => range.id === input.range);
  if (definition === undefined || input.width <= 0) return null;
  const bars = input.mode === 'candle' ? liveCandles(input.candles.slice(-definition.count), input.live) : [];
  const samples = input.mode === 'candle'
    ? bars.map((bar) => ({ t: bar.timeMs, v: bar.close }))
    : seriesPoints(input, definition.count);
  const secondsLine = input.fixedSeconds && input.mode === 'line';
  const latest = samples.at(-1)?.t ?? 0;
  // Keep the time scale stable as the first marks arrive. A single mark already
  // has a real position and price, even before there's a segment to draw.
  const points = secondsLine
    ? samples.filter(point => latest - point.t < definition.count * 1_000)
    : samples;
  if (points.length < (input.fixedSeconds ? 1 : 2)) return null;

  const { insets } = input;
  const plotWidth = input.width - insets.left - insets.right;
  const plotHeight = input.height - insets.top - insets.bottom;
  const start = (points[0] as LiveTick).t;
  const end = Math.max((points[points.length - 1] as LiveTick).t, start + 1);
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    if (point.v < min) min = point.v;
    if (point.v > max) max = point.v;
  }
  for (const bar of bars) {
    if (bar.low < min) min = bar.low;
    if (bar.high > max) max = bar.high;
  }
  // Candles sit inside the canvas: half a slot of room at each end so the first and last bodies fit.
  const slot = input.fixedSeconds && bars.length ? plotWidth / Math.max(12, (end - start) / 1_000 + 1)
    : bars.length > 1 ? plotWidth / bars.length : 0;
  let pad = (max - min) * 0.08 || max * 0.002 || 1;
  // The 1-second line fits only the marks on screen, which can sit a dollar apart: fitted to them, every
  // new mark rescaled the whole plot and the line leapt from flat to full height. It shows at least
  // `SECONDS_MIN_SPAN` of the price, centred on the marks, so a small move is a small move and the scale
  // changes only when the price really travels (and then eases, `useLineScroll`).
  if (secondsLine) {
    // From the very first mark too, so the second mark never shrinks the scale out from under the first.
    const floor = ((max + min) / 2) * SECONDS_MIN_SPAN;
    pad = Math.max((max - min) * 0.08, (floor - (max - min)) / 2);
  }
  const low = min - pad;
  const span = max + pad - low;
  const xOf = (t: number) => {
    if (secondsLine) {
      return insets.left + plotWidth - (1 + (latest - t) / 1_000) * plotWidth / definition.count;
    }
    return input.fixedSeconds && bars.length
      ? insets.left + plotWidth - slot / 2 - (latest - t) * slot / 1_000
      : insets.left + slot / 2 + ((t - start) / (end - start)) * (plotWidth - slot);
  };
  const yOf = (v: number) => insets.top + (1 - (v - low) / span) * plotHeight;
  const laid = points.map((point) => ({ x: xOf(point.t), y: yOf(point.v) }));
  const controls = monotoneControls(laid);
  const floor = input.height - insets.bottom;
  const last = laid[laid.length - 1] as { x: number; y: number };

  const open = (points[0] as LiveTick).v;
  const closing = (points[points.length - 1] as LiveTick).v;
  const time = input.fixedSeconds ? secondLabel : timeFormatter(input.range);
  const changeOf = (value: number) => changeText(open, value);
  // On the seconds line the levels mark the visible span (so they stay put while the line moves), elsewhere
  // the marks' own range.
  const top = secondsLine ? low + span * 0.9 : max;
  const bottom = secondsLine ? low + span * 0.1 : min;
  const levels = Array.from({ length: LEVELS }, (_, index) => {
    const value = top - ((top - bottom) * index) / (LEVELS - 1);
    const label = span >= 100 ? WHOLE_PRICE.format(value) : formatChartPrice(value, false);
    return { y: yOf(value), label };
  });

  return {
    key: `${input.range}:${input.mode}:${input.width}`,
    mode: input.mode,
    candles: candleGeometry(bars, xOf, yOf, slot * 0.62),
    width: input.width,
    height: input.height,
    xs: laid.map((point) => point.x),
    ys: laid.map((point) => point.y),
    c1ys: controls.c1ys,
    c2ys: controls.c2ys,
    plotLeft: insets.left,
    plotRight: input.width - insets.right,
    floor,
    up: closing >= open,
    lastX: last.x,
    lastY: last.y,
    lastLabel: formatChartPrice(closing, false),
    ...(secondsLine ? { scale: { middle: (min + max) / 2, perPixel: span / plotHeight } } : {}),
    levels: levels.filter((level, index) => index === 0 || levels[index - 1]?.label !== level.label),
    prices: points.map((point) => formatChartPrice(point.v)),
    times: points.map((point) => time(point.t)),
    changes: points.map((point) => changeOf(point.v)),
    rising: points.map((point) => (point.v >= open ? 1 : 0)),
    change: changeOf(closing),
  };
}

function secondLabel(timeMs: number) {
  const date = new Date(timeMs);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
}

function candleGeometry(
  bars: readonly MarketCandle[],
  xOf: (t: number) => number,
  yOf: (v: number) => number,
  bodyWidth: number,
): CandleGeometry {
  const geometry = { xs: [] as number[], bodyTops: [] as number[], bodyHeights: [] as number[], wickTops: [] as number[], wickBottoms: [] as number[], up: [] as number[] };
  for (const bar of bars) {
    const top = yOf(Math.max(bar.open, bar.close));
    geometry.xs.push(xOf(bar.timeMs));
    geometry.bodyTops.push(top);
    geometry.bodyHeights.push(Math.max(yOf(Math.min(bar.open, bar.close)) - top, 1.5));
    geometry.wickTops.push(yOf(bar.high));
    geometry.wickBottoms.push(yOf(bar.low));
    geometry.up.push(bar.close >= bar.open ? 1 : 0);
  }
  return { ...geometry, bodyWidth };
}

/** The candles with the live mark folded into the last one, so the forming candle moves with the price. */
function liveCandles(candles: readonly MarketCandle[], live: number | null): MarketCandle[] {
  const bars = [...candles];
  const last = bars[bars.length - 1];
  if (last !== undefined && live !== null && Number.isFinite(live) && live > 0) {
    bars[bars.length - 1] = { ...last, close: live, high: Math.max(last.high, live), low: Math.min(last.low, live) };
  }
  return bars;
}

/** The range's closes by time, with the live mark (and, on `LIVE`, the streamed marks) at the end. */
function seriesPoints(
  input: {
    readonly candles: readonly MarketCandle[];
    readonly range: ChartRange;
    readonly live: number | null;
    readonly ticks: readonly LiveTick[];
    readonly liveAt: number;
  },
  count: number,
): LiveTick[] {
  const points: LiveTick[] = input.candles.slice(-count).map((candle) => ({ t: candle.timeMs, v: candle.close }));
  const lastCandle = points[points.length - 1]?.t ?? 0;
  if (input.range === 'LIVE') {
    for (const tick of input.ticks) if (tick.t > lastCandle) points.push(tick);
  }
  const live = input.live;
  if (live !== null && Number.isFinite(live) && live > 0 && points.length > 0) {
    const tail = points[points.length - 1] as LiveTick;
    if (input.range === 'LIVE' && input.liveAt > tail.t) points.push({ t: input.liveAt, v: live });
    else if (input.range !== 'LIVE' || input.liveAt === tail.t) points[points.length - 1] = { t: tail.t, v: live };
  }
  return points;
}

/** `+$1,232.50 (+2.86%)` against the range's first point, with a true minus. */
function changeText(open: number, value: number): string {
  const delta = value - open;
  const percent = open === 0 ? 0 : (delta / open) * 100;
  const sign = delta < 0 ? '\u2212' : '+';
  const percentText = Math.abs(percent).toFixed(2);
  const percentSign = percentText === '0.00' ? '' : sign;
  return `${sign}${formatChartPrice(Math.abs(delta))} (${percentSign}${percentText}%)`;
}

const WHOLE_PRICE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const CENT_PRICE = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DATE_FORMATS = new Map<ChartRange, Intl.DateTimeFormat>();

/** Cents for provider numbers used only for chart display. */
export function formatChartPrice(value: number, dollar = true): string {
  const unit = dollar ? '$' : '';
  return value > 0 && value < 0.01 ? `<${unit}0.01` : `${unit}${CENT_PRICE.format(value)}`;
}

function timeFormatter(range: ChartRange): (timeMs: number) => string {
  const options: Intl.DateTimeFormatOptions = range === 'LIVE' || range === '1D'
    ? { hour: 'numeric', minute: '2-digit' }
    : range === '1W'
      ? { weekday: 'short', hour: 'numeric' }
      : range === 'ALL'
        ? { month: 'short', year: 'numeric' }
        : { month: 'short', day: 'numeric' };
  let format = DATE_FORMATS.get(range);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(undefined, options);
    DATE_FORMATS.set(range, format);
  }
  const shown = format;
  return (timeMs) => shown.format(new Date(timeMs));
}

/**
 * A smooth line through the points that never overshoots them (monotone cubic, Fritsch–Carlson), so
 * a peak on the curve is a real price, not an artefact of the smoothing. Returns each segment's two
 * control heights; the control x positions sit a third of the way along the segment at any zoom.
 */
function monotoneControls(points: readonly { readonly x: number; readonly y: number }[]) {
  const count = points.length;
  const at = (index: number) => points[index] as { x: number; y: number };
  const slopes: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const a = at(index);
    const b = at(index + 1);
    slopes.push(b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x));
  }
  const tangents: number[] = [slopes[0] ?? 0];
  for (let index = 1; index < count - 1; index += 1) {
    const before = slopes[index - 1] as number;
    const after = slopes[index] as number;
    tangents.push(before * after <= 0 ? 0 : (before + after) / 2);
  }
  tangents.push(slopes[count - 2] ?? 0);
  for (let index = 0; index < count - 1; index += 1) {
    const slope = slopes[index] as number;
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const a = (tangents[index] as number) / slope;
    const b = (tangents[index + 1] as number) / slope;
    const length = a * a + b * b;
    if (length > 9) {
      const scale = 3 / Math.sqrt(length);
      tangents[index] = scale * a * slope;
      tangents[index + 1] = scale * b * slope;
    }
  }
  const c1ys: number[] = [];
  const c2ys: number[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const a = at(index);
    const b = at(index + 1);
    const third = (b.x - a.x) / 3;
    c1ys.push(a.y + (tangents[index] as number) * third);
    c2ys.push(b.y - (tangents[index + 1] as number) * third);
  }
  return { c1ys, c2ys };
}
