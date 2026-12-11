import { fetch } from 'expo/fetch';

import { EVENTS_FEED_VERSION, EVENTS_FEED_VERSION_PARAM } from '@/integrations/market-data/eventsFeedProtocol';
import {
  GOAL_HISTORY_DAY_MS, GOAL_HISTORY_DAYS, GOAL_HISTORY_PATH, GOAL_HISTORY_WEEK_MS,
  TOKEN_CHART_PRICE_DECIMALS, TOKEN_CHART_VIEW, TOKEN_CHART_VIEW_PARAM,
  type GoalHistory, type GoalHistoryPoint, type NewsHistoryCoin,
} from '@/integrations/market-data/goalHistoryProtocol';

const CACHE_AGE_MS = 15 * 60_000;
const HISTORY_TIMEOUT_MS = 7_000;
export const COINGECKO_ATTRIBUTION_URL = 'https://www.coingecko.com/en/api';
const cache = new Map<string, { readonly data: GoalHistory; readonly fetchedAtMs: number }>();
const chartPrice = new RegExp(`^(?:0|[1-9]\\d{0,8})\\.\\d{${TOKEN_CHART_PRICE_DECIMALS}}$`, 'u');

export async function fetchGoalHistory(
  origin: string, signal: AbortSignal, mint?: string, view?: typeof TOKEN_CHART_VIEW,
): Promise<GoalHistory> {
  const url = new URL(GOAL_HISTORY_PATH, origin);
  if (mint !== undefined) {
    url.searchParams.set('mint', mint);
    if (view === TOKEN_CHART_VIEW) url.searchParams.set(TOKEN_CHART_VIEW_PARAM, view);
  }
  return fetchHistory(url, signal, mint ?? 'SOL');
}

export function fetchNewsCoinHistory(origin: string, signal: AbortSignal, coin: NewsHistoryCoin): Promise<GoalHistory> {
  if (coin === 'solana') return fetchGoalHistory(origin, signal);
  const url = new URL(GOAL_HISTORY_PATH, origin);
  url.searchParams.set('coin', coin);
  url.searchParams.set(EVENTS_FEED_VERSION_PARAM, EVENTS_FEED_VERSION);
  return fetchHistory(url, signal, coin);
}

async function fetchHistory(url: URL, signal: AbortSignal, asset: string): Promise<GoalHistory> {
  const key = url.toString();
  const cached = cache.get(key);
  const needsSeries = url.searchParams.has(EVENTS_FEED_VERSION_PARAM);
  if (cached !== undefined && Date.now() - cached.fetchedAtMs < CACHE_AGE_MS &&
      (!needsSeries || cached.data.series.length >= 2)) return cached.data;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, HISTORY_TIMEOUT_MS);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    const response = await fetch(key, {
      headers: { accept: 'application/json' }, signal: controller.signal,
    });
    if (!response.ok) throw new Error('Token price history is unavailable.');
    const value: unknown = await response.json();
    const data = url.searchParams.get(TOKEN_CHART_VIEW_PARAM) === TOKEN_CHART_VIEW
      ? parseChartHistory(value, asset)
      : parseHistory(value, asset);
    if (!controller.signal.aborted && (!needsSeries || data.series.length >= 2)) {
      if (cache.size >= 24) cache.delete(cache.keys().next().value!);
      cache.set(key, { data, fetchedAtMs: Date.now() });
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function parseChartHistory(value: unknown, asset: string): GoalHistory {
  const data = value as Partial<GoalHistory> | null;
  if (data?.asset !== asset || data.source !== 'CoinGecko') throw new Error('Token chart is unavailable.');
  const series = parseSeries(data.series, isChartPoint);
  const start = series[0];
  const end = series.at(-1);
  if (start === undefined || end === undefined || start === end ||
      end.atMs > Date.now() + 60_000 || end.atMs - start.atMs > GOAL_HISTORY_DAYS * GOAL_HISTORY_DAY_MS) {
    throw new Error('Token chart is unavailable.');
  }
  return { asset, source: 'CoinGecko', start, end, worstWeek: null, series };
}

function parseHistory(value: unknown, expectedAsset: string): GoalHistory {
  const data = value as Partial<GoalHistory> | null;
  if (data?.asset !== expectedAsset || data.source !== 'CoinGecko' || !validPoint(data.start) || !validPoint(data.end) ||
      Math.abs(data.end.atMs - data.start.atMs - GOAL_HISTORY_DAYS * GOAL_HISTORY_DAY_MS) > 2 * 3_600_000 ||
      data.end.atMs > Date.now() + 60_000 || Date.now() - data.end.atMs > 7 * 3_600_000) {
    throw new Error('Token price history is unavailable.');
  }
  const week = data.worstWeek;
  const worstWeek = week != null && validPoint(week.start) && validPoint(week.end) &&
    week.end.atMs - week.start.atMs === GOAL_HISTORY_WEEK_MS &&
    week.start.atMs >= data.end.atMs - GOAL_HISTORY_DAYS * GOAL_HISTORY_DAY_MS &&
    week.end.atMs <= data.end.atMs && priceBaseUnits(week.end) < priceBaseUnits(week.start) ? week : null;
  return { asset: data.asset, source: data.source, start: data.start, end: data.end, worstWeek, series: parseSeries(data.series) };
}

/** The drawing series, oldest first, inside the window; anything malformed or out of order is dropped. */
function parseSeries(value: unknown, isPoint = validPoint): readonly GoalHistoryPoint[] {
  if (!Array.isArray(value)) return [];
  const series: GoalHistoryPoint[] = [];
  for (const point of value.slice(0, 400) as (GoalHistoryPoint | undefined)[]) {
    if (!isPoint(point)) continue;
    const last = series[series.length - 1];
    if (last !== undefined && point.atMs <= last.atMs) continue;
    series.push({ atMs: point.atMs, priceUsd: point.priceUsd });
  }
  return series;
}

function isChartPoint(value: GoalHistoryPoint | undefined): value is GoalHistoryPoint {
  return value != null && Number.isSafeInteger(value.atMs) && value.atMs > 0 && typeof value.priceUsd === 'string' &&
    chartPrice.test(value.priceUsd) && /[1-9]/u.test(value.priceUsd);
}

function priceBaseUnits(point: GoalHistoryPoint): bigint {
  return BigInt(point.priceUsd.replace('.', ''));
}

function validPoint(value: GoalHistoryPoint | undefined): value is GoalHistoryPoint {
  return value != null && Number.isSafeInteger(value.atMs) && value.atMs > 0 && typeof value.priceUsd === 'string' &&
    /^(?:0|[1-9]\d{0,8})\.\d{8}$/u.test(value.priceUsd) && value.priceUsd !== '0.00000000';
}
