import { formatPerpPrice, formatSignedBpsPercent, parseAmount } from '@/domain/money/amount';
import { GOAL_HISTORY_DAY_MS as DAY_MS, GOAL_HISTORY_DAYS, type GoalHistoryPoint } from '@/integrations/market-data/goalHistoryProtocol';
import type { MajorFinanceEvent } from '@/integrations/market-data/marketBriefing';
import { dp } from '@/theme/density';

const PRICE_DECIMALS = 8;
const MINUS = '\u2212';

export const EVENT_BADGE_SIZE = dp(18);
export const EVENT_BADGE_STEP = EVENT_BADGE_SIZE + 4;

/** Keep numbered badges in order and inside the plot, including releases at the same instant. */
export function placeEventBadges(anchors: readonly number[], width: number) {
  if (width < EVENT_BADGE_SIZE || anchors.length === 0) return { points: [], rows: 1 };

  const edge = EVENT_BADGE_SIZE / 2;
  const perRow = 1 + Math.floor((width - EVENT_BADGE_SIZE) / EVENT_BADGE_STEP);
  const rows = Math.ceil(anchors.length / perRow);
  const rowSize = Math.ceil(anchors.length / rows);
  let previous = edge - EVENT_BADGE_STEP;
  const points = anchors.map((anchor, index) => {
    const row = Math.floor(index / rowSize);
    const column = index % rowSize;
    if (column === 0) previous = edge - EVENT_BADGE_STEP;
    const remaining = Math.min(rowSize, anchors.length - row * rowSize) - column - 1;
    const right = width - edge - remaining * EVENT_BADGE_STEP;
    const x = Math.max(previous + EVENT_BADGE_STEP, Math.min(anchor, right));
    previous = x;
    return { x, row };
  });
  return { points, rows };
}

/** A past release with its place on the chart: `number` counts them oldest first, as the badges do. */
export type PastEvent = MajorFinanceEvent & { readonly number: number; readonly move: EventMove | null };

/** What Bitcoin did across a release: from the last price before it to a day after (or now, if sooner). */
export type EventMove = { readonly bps: number; readonly text: string; readonly span: '24h' | 'since' };

export function marketEventKey(event: Pick<MajorFinanceEvent, 'scheduledAtMs' | 'event'>): string {
  return `${event.scheduledAtMs}:${event.event}`;
}

/**
 * Upcoming releases are soonest first. The last 30 days of releases are newest first, with numbers
 * starting at 1 for the oldest. Add a price move only where the series covers it.
 */
export function splitEvents(
  events: readonly MajorFinanceEvent[],
  series: readonly GoalHistoryPoint[],
  nowMs: number,
): { readonly ahead: readonly MajorFinanceEvent[]; readonly past: readonly PastEvent[] } {
  const sorted = [...events].sort((a, b) => a.scheduledAtMs - b.scheduledAtMs);
  const ahead = sorted.filter((event) => event.scheduledAtMs >= nowMs);
  const first = nowMs - GOAL_HISTORY_DAYS * DAY_MS;
  const pastAscending = sorted.filter((event) => event.scheduledAtMs < nowMs && event.scheduledAtMs >= first);
  const past = pastAscending.map((event, index) => ({ ...event, number: index + 1, move: moveAcross(series, event.scheduledAtMs, nowMs) }));
  return { ahead, past: past.reverse() };
}

/** The price at or just before `atMs`, or `null` when the series starts after it. */
export function sampleAt(series: readonly GoalHistoryPoint[], atMs: number): GoalHistoryPoint | null {
  let best: GoalHistoryPoint | null = null;
  for (const point of series) {
    if (point.atMs > atMs) break;
    best = point;
  }
  return best;
}

function moveAcross(series: readonly GoalHistoryPoint[], atMs: number, nowMs: number): EventMove | null {
  const before = sampleAt(series, atMs);
  const span = atMs + DAY_MS <= nowMs ? '24h' : 'since';
  const after = span === '24h' ? sampleAt(series, atMs + DAY_MS) : series[series.length - 1] ?? null;
  if (before === null || after === null || after.atMs <= before.atMs) return null;
  const from = units(before.priceUsd);
  const to = units(after.priceUsd);
  if (from <= 0n) return null;
  const bps = Number(((to - from) * 10_000n) / from);
  return { bps, span, text: formatSignedBpsPercent(bps).replace('-', MINUS) };
}

/** A series price as the app shows prices. */
export function priceText(point: GoalHistoryPoint): string {
  return formatPerpPrice(parseAmount(point.priceUsd, PRICE_DECIMALS));
}

/** The change from `from` to `to`, signed, as a percent (`+1.24%`). */
export function changeText(from: GoalHistoryPoint, to: GoalHistoryPoint): { readonly bps: number; readonly text: string } {
  const a = units(from.priceUsd);
  const b = units(to.priceUsd);
  const bps = a <= 0n ? 0 : Number(((b - a) * 10_000n) / a);
  return { bps, text: formatSignedBpsPercent(bps).replace('-', MINUS) };
}

function units(priceUsd: string): bigint {
  return parseAmount(priceUsd, PRICE_DECIMALS).baseUnits;
}

/** `In 2d 4h`, `In 3h 20m`, `In 12m`, or `Now` once due. */
export function countdownText(atMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.round((atMs - nowMs) / 60_000));
  if (minutes === 0) return 'Now';
  const d = Math.floor(minutes / 1_440);
  const h = Math.floor((minutes % 1_440) / 60);
  const m = minutes % 60;
  if (d > 0) return `In ${d}d ${h}h`;
  if (h > 0) return `In ${h}h ${m}m`;
  return `In ${m}m`;
}

const EVENT_TIME = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const DAY_TIME = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function eventTimeText(atMs: number): string {
  return EVENT_TIME.format(atMs);
}

export function dayText(atMs: number): string {
  return DAY.format(atMs);
}

export function dayTimeText(atMs: number): string {
  return DAY_TIME.format(atMs);
}
