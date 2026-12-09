import { EVENTS_FEED_VERSION, EVENTS_FEED_VERSION_PARAM } from '../../../src/integrations/market-data/eventsFeedProtocol';
import {
  GOAL_HISTORY_DAY_MS,
  GOAL_HISTORY_DAYS,
  GOAL_HISTORY_PATH,
  GOAL_HISTORY_SERIES_STEP_MS,
  GOAL_HISTORY_WEEK_MS,
  isNewsHistoryCoin,
  type GoalHistory,
  type GoalHistoryPoint,
  type GoalHistoryWindow,
} from '../../../src/integrations/market-data/goalHistoryProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';

import { ConfigurationError, resolveCoinGeckoConfig, type WorkerEnv } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { isOriginAllowed, readJsonBody } from './http';
import type { WorkerWaitUntilContext } from './marketBriefingHandler';
import type { PublicDataResult } from './publicDataRouter';

const OPERATION = 'goal_history.read';
const CACHE_NAME = 'perpal-goal-history-v4';
const CACHE_CONTROL = 'public, max-age=900, s-maxage=1800';
const MAX_BODY_BYTES = 128 * 1024;
const UPSTREAM_TIMEOUT_MS = 5_000;
const SAMPLE_TOLERANCE_MS = 2 * 3_600_000;
const MAX_END_AGE_MS = 6 * 3_600_000;

type HistoryStage = 'rate_limit' | 'config' | 'cache' | 'fetch' | 'body' | 'samples';

export async function handleGoalHistoryRequest(
  request: Request,
  env: WorkerEnv,
  context: WorkerWaitUntilContext,
  traceId: string,
): Promise<PublicDataResult> {
  function reject(status: number, code: string, outcome: 'error' | 'rejected'): PublicDataResult {
    const response = errorResponse(status, code, 'Token price history is unavailable.', traceId);
    response.headers.set('cache-control', 'no-store');
    return { response, outcome, operation: OPERATION };
  }

  if (!isOriginAllowed(request, [])) return reject(403, 'origin_not_allowed', 'rejected');
  if (request.method !== 'GET') return reject(405, 'method_not_allowed', 'rejected');
  const requestUrl = new URL(request.url);
  const query = requestUrl.searchParams;
  const mint = query.get('mint');
  const coin = query.get('coin');
  const versionedCoin = query.size === 2 && isNewsHistoryCoin(coin) &&
    query.get(EVENTS_FEED_VERSION_PARAM) === EVENTS_FEED_VERSION;
  const legacyQuery = query.size === 1 && (isSwapMint(mint) || isNewsHistoryCoin(coin));
  if (requestUrl.search !== '' && !legacyQuery && !versionedCoin) {
    return reject(400, 'query_not_supported', 'rejected');
  }
  if (env.GLOBAL_RATE_LIMITER === undefined) return reject(503, 'rate_limit_unavailable', 'error');

  let stage: HistoryStage = 'rate_limit';
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = await env.GLOBAL_RATE_LIMITER.limit({ key: `mainnet:${GOAL_HISTORY_PATH}` });
    if (!limit.success) return reject(429, 'rate_limited', 'rejected');
    stage = 'config';
    const config = resolveCoinGeckoConfig(env);
    stage = 'cache';
    if (versionedCoin) query.delete(EVENTS_FEED_VERSION_PARAM);
    const cacheKey = new Request(requestUrl.toString());
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached !== undefined) return { response: new Response(cached.body, cached), outcome: 'ok', operation: OPERATION };

    const started = performance.now();
    const url = new URL(mint === null ? `/api/v3/coins/${coin ?? 'solana'}/market_chart`
      : `/api/v3/coins/solana/contract/${mint}/market_chart`, config.origin);
    url.searchParams.set('vs_currency', 'usd');
    url.searchParams.set('days', String(GOAL_HISTORY_DAYS + 1));
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    stage = 'fetch';
    const upstream = await fetch(url, {
      headers: {
        accept: 'application/json',
        ...(config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey }),
      },
      // Reject redirect responses below before credentials can be sent to another origin.
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!upstream.ok) {
      console.warn('[Goal history]', { traceId, stage, status: upstream.status });
      return reject(502, 'goal_history_unavailable', 'error');
    }
    stage = 'body';
    const body = await readJsonBody(upstream, MAX_BODY_BYTES);
    if (!body.ok) {
      console.warn('[Goal history]', { traceId, stage, code: body.code });
      return reject(502, 'goal_history_unavailable', 'error');
    }
    stage = 'samples';
    const history = parseGoalHistory(body.payload, Date.now(), mint ?? coin ?? 'SOL');
    const response = new Response(JSON.stringify(history), {
      headers: { ...JSON_HEADERS, 'cache-control': CACHE_CONTROL },
    });
    context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => undefined));
    return { response, outcome: 'ok', operation: OPERATION, upstreamMs: performance.now() - started };
  } catch (cause) {
    console.warn('[Goal history]', { traceId, stage, code: cause instanceof Error ? cause.name : 'unknown' });
    return cause instanceof ConfigurationError
      ? reject(503, 'goal_history_unconfigured', 'error')
      : reject(502, 'goal_history_unavailable', 'error');
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export function parseGoalHistory(value: unknown, nowMs: number, asset = 'SOL'): GoalHistory {
  const prices = typeof value === 'object' && value !== null && 'prices' in value ? value.prices : null;
  if (!Array.isArray(prices) || prices.length > 2_000) throw new Error('Invalid CoinGecko history.');
  const points: { atMs: number; price: number }[] = [];
  for (const row of prices) {
    if (!Array.isArray(row)) continue;
    const [atMs, price] = row as unknown[];
    if (typeof atMs !== 'number' || !Number.isSafeInteger(atMs) || atMs <= 0 || atMs > nowMs ||
        typeof price !== 'number' || !Number.isFinite(price) || price < 0.00000001 || price >= 1e9) continue;
    points.push({ atMs, price });
  }
  let end = points[0];
  for (const point of points) if (end === undefined || point.atMs > end.atMs) end = point;
  if (end === undefined || nowMs - end.atMs > MAX_END_AGE_MS) throw new Error('No current SOL history.');

  const targetMs = end.atMs - GOAL_HISTORY_DAYS * GOAL_HISTORY_DAY_MS;
  let start: (typeof points)[number] | undefined;
  for (const point of points) {
    if (start === undefined || Math.abs(point.atMs - targetMs) < Math.abs(start.atMs - targetMs)) start = point;
  }
  if (start === undefined || Math.abs(start.atMs - targetMs) > SAMPLE_TOLERANCE_MS) {
    throw new Error('The SOL history window is incomplete.');
  }
  return {
    asset,
    source: 'CoinGecko',
    start: { atMs: start.atMs, priceUsd: start.price.toFixed(8) },
    end: { atMs: end.atMs, priceUsd: end.price.toFixed(8) },
    worstWeek: worstCompletedWeek(points, targetMs),
    series: seriesOf(points, start.atMs),
  };
}

/** The window's prices oldest first, the first sample at or after each six-hour step, and the last one. */
function seriesOf(points: readonly { atMs: number; price: number }[], fromMs: number): GoalHistoryPoint[] {
  const sorted = points.filter((point) => point.atMs >= fromMs).sort((a, b) => a.atMs - b.atMs);
  const series: GoalHistoryPoint[] = [];
  let next = fromMs;
  for (const point of sorted) {
    if (point.atMs < next) continue;
    series.push({ atMs: point.atMs, priceUsd: point.price.toFixed(8) });
    next = point.atMs + GOAL_HISTORY_SERIES_STEP_MS;
  }
  const last = sorted[sorted.length - 1];
  if (last !== undefined && series[series.length - 1]?.atMs !== last.atMs) {
    series.push({ atMs: last.atMs, priceUsd: last.price.toFixed(8) });
  }
  return series;
}

function worstCompletedWeek(
  points: readonly { atMs: number; price: number }[],
  earliestMs: number,
): GoalHistoryWindow | null {
  const days = new Map<number, { priceUsd: string; scaled: bigint }>();
  for (const { atMs, price } of points) {
    if (atMs < earliestMs || atMs % GOAL_HISTORY_DAY_MS !== 0) continue;
    const priceUsd = price.toFixed(8);
    days.set(atMs, { priceUsd, scaled: BigInt(priceUsd.replace('.', '')) });
  }

  let worst: GoalHistoryWindow | null = null;
  let worstStart = 1n;
  let worstEnd = 1n;
  for (const [atMs, start] of days) {
    const endMs = atMs + GOAL_HISTORY_WEEK_MS;
    const end = days.get(endMs);
    if (end === undefined || end.scaled * worstStart >= start.scaled * worstEnd) continue;
    worst = { start: { atMs, priceUsd: start.priceUsd }, end: { atMs: endMs, priceUsd: end.priceUsd } };
    worstStart = start.scaled;
    worstEnd = end.scaled;
  }
  return worst;
}
