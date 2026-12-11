import { EVENTS_FEED_VERSION, EVENTS_FEED_VERSION_PARAM, EVENTS_ONLY_VIEW } from '../../../src/integrations/market-data/eventsFeedProtocol';

import {
  ConfigurationError,
  resolveCoinGeckoConfig,
  resolveEconomicCalendarUrl,
  resolvePublicMarketBriefingConfig,
  type PublicMarketBriefingConfig,
  type WorkerEnv,
} from './env';
import { isOriginAllowed, readJsonBody, readBoundedText } from './http';
import { parseCoinGeckoNews, parseEconomicCalendar, parsePublicMarketBriefing } from './marketBriefing';
import { addNewsTokenMarkets } from './newsTokenMarkets';

import { PublicReadCache } from './publicReadCache';

const briefingReads = new PublicReadCache<{ body: string; headers: [string, string][] }>();

export const MARKET_BRIEFING_PATH = '/v1/market-briefing';

const CACHE_NAME = 'perpal-market-briefing-v6';
const MAX_RESPONSE_BYTES = 512 * 1024;
const UPSTREAM_TIMEOUT_MS = 8_000;
/** Retry the primary feed sooner when the response contains only fallback news. */
const PARTIAL_CACHE = 'public, max-age=30, s-maxage=60';
const JSON_HEADERS = {
  'cache-control': 'public, max-age=60, s-maxage=600',
  'content-type': 'application/json',
} as const;

export type MarketBriefingRouteResult = {
  readonly response: Response;
  readonly outcome: 'ok' | 'error' | 'rejected';
  readonly upstreamMs?: number;
};

export type WorkerWaitUntilContext = {
  readonly waitUntil: (promise: Promise<unknown>) => void;
};

export async function handleMarketBriefingRequest(
  request: Request,
  env: WorkerEnv,
  context: WorkerWaitUntilContext,
  traceId: string,
): Promise<MarketBriefingRouteResult> {
  if (!isOriginAllowed(request, [])) {
    return result(errorResponse(403, 'origin_not_allowed', traceId), 'rejected');
  }

  if (request.method !== 'GET') {
    return result(errorResponse(405, 'method_not_allowed', traceId), 'rejected');
  }
  const requestUrl = new URL(request.url);
  const query = requestUrl.searchParams;
  const eventsOnly = query.size === 1 && query.get('view') === EVENTS_ONLY_VIEW;
  if (!eventsOnly && requestUrl.search !== '' && (query.size !== 1 || query.get(EVENTS_FEED_VERSION_PARAM) !== EVENTS_FEED_VERSION)) {
    return result(errorResponse(400, 'query_not_supported', traceId), 'rejected');
  }

  if (env.GLOBAL_RATE_LIMITER === undefined) {
    return result(errorResponse(503, 'rate_limit_unavailable', traceId), 'error');
  }

  const rateLimit = await env.GLOBAL_RATE_LIMITER.limit({
    key: `mainnet:${MARKET_BRIEFING_PATH}${eventsOnly ? ':events' : ''}`,
  });

  if (!rateLimit.success) {
    return result(errorResponse(429, 'rate_limited', traceId), 'rejected');
  }

  try {
    const cache = await caches.open(CACHE_NAME);
    query.delete(EVENTS_FEED_VERSION_PARAM);
    const cacheKey = new Request(requestUrl.toString());
    const cached = await cache.match(cacheKey);

    if (cached !== undefined) {
      return result(new Response(cached.body, cached), 'ok');
    }

    const started = performance.now();
    const shared = await briefingReads.get(cacheKey.url, async (signal) => {
      const upstream = eventsOnly ? await fetchEvents(env, signal)
        : await fetchBriefing(resolvePublicMarketBriefingConfig(env), env, traceId, signal);
      return { body: await upstream.text(), headers: [...upstream.headers] };
    }, request.signal);
    const response = new Response(shared.body, { headers: shared.headers });
    context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => undefined));
    return result(response, 'ok', performance.now() - started);
  } catch (cause) {
    const misconfigured = cause instanceof ConfigurationError;
    console.error(JSON.stringify({
      traceId,
      operation: 'markets.briefing',
      outcome: 'error',
      errorName: cause instanceof Error ? cause.name : typeof cause,
      errorMessage: cause instanceof Error ? cause.message : 'unknown',
    }));
    return result(
      errorResponse(
        misconfigured ? 503 : 502,
        misconfigured ? 'gateway_misconfigured' : 'market_briefing_unavailable',
        traceId,
      ),
      'error',
    );
  }
}

async function fetchEvents(env: WorkerEnv, signal: AbortSignal): Promise<Response> {
  const nowMs = Date.now();
  const calendar = await fetchJson('FXMacroData calendar', economicCalendarWindow(resolveEconomicCalendarUrl(env), nowMs), AbortSignal.any([signal, AbortSignal.timeout(4_000)]));
  const events = parseEconomicCalendar(calendar, nowMs);
  if (events === null) throw new Error('The official calendar is unavailable.');
  return new Response(JSON.stringify({ events, fetchedAtMs: nowMs }), { headers: JSON_HEADERS });
}

async function fetchBriefing(config: PublicMarketBriefingConfig, env: WorkerEnv, traceId: string, caller: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  const nowMs = Date.now();
  const primarySignal = AbortSignal.any([caller, controller.signal]);
  const optional = AbortSignal.any([primarySignal, AbortSignal.timeout(3_000)]);

  try {
    // Separate requests allow each successful source to contribute to the briefing.
    const settled = await Promise.allSettled([
      fetchCoinGeckoNews(env, nowMs, primarySignal),
      fetchText('CoinDesk news', config.cryptoNewsUrl, 'application/xml', optional),
      fetchText('MarketWatch news', config.marketsNewsUrl, 'application/xml', optional),
      fetchText('Federal Reserve news', config.fedNewsUrl, 'text/xml', optional),
      fetchJson('FXMacroData calendar', economicCalendarWindow(config.economicCalendarUrl, nowMs), primarySignal),
    ] as const);
    const failed = settled.flatMap((entry) => entry.status === 'rejected'
      ? [entry.reason instanceof Error ? entry.reason.message : 'unknown']
      : []);
    if (failed.length > 0) {
      console.warn(JSON.stringify({ traceId, operation: 'markets.briefing.source', outcome: 'partial', failed }));
    }
    const value = <T,>(entry: PromiseSettledResult<T>): T | null => (entry.status === 'fulfilled' ? entry.value : null);
    const [primary, crypto, markets, fed, events] = settled;
    const body = parsePublicMarketBriefing(
      value(crypto),
      value(markets),
      value(fed),
      value(events),
      nowMs,
      value(primary) ?? [],
    );
    const news = await addNewsTokenMarkets(body.news, env, AbortSignal.any([primarySignal, AbortSignal.timeout(750)]), traceId);
    return new Response(JSON.stringify({ ...body, news }), {
      status: 200,
      headers: primary.status === 'fulfilled' ? JSON_HEADERS : { ...JSON_HEADERS, 'cache-control': PARTIAL_CACHE },
    });
  } finally {
    clearTimeout(timeout);
  }
}

function economicCalendarWindow(origin: string, nowMs: number): string {
  const url = new URL(origin);
  const windowMs = 30 * 86_400_000;
  url.searchParams.set('start_date', new Date(nowMs - windowMs).toISOString().slice(0, 10));
  url.searchParams.set('end_date', new Date(nowMs + windowMs).toISOString().slice(0, 10));
  return url.toString();
}

export async function fetchCoinGeckoNews(env: WorkerEnv, nowMs: number, signal: AbortSignal, coinId?: string) {
  const config = resolveCoinGeckoConfig(env);
  if (config.keyHeader !== 'x-cg-pro-api-key' || config.apiKey === null) {
    throw new Error('CoinGecko news requires a Pro API key with news access.');
  }

  const url = new URL('/api/v3/news', config.origin);
  url.searchParams.set('per_page', '20');
  if (coinId !== undefined) {
    url.searchParams.set('coin_id', coinId);
    url.searchParams.set('type', 'news');
  }
  const upstream = await fetch(url, {
    headers: { accept: 'application/json', [config.keyHeader]: config.apiKey },
    redirect: 'manual',
    signal,
  });
  if (!upstream.ok) throw new Error(`CoinGecko news returned HTTP ${upstream.status}.`);
  const body = await readJsonBody(upstream, 128 * 1024);
  if (!body.ok) throw new Error(`CoinGecko news returned ${body.code}.`);
  const articles = parseCoinGeckoNews(body.payload, nowMs);
  if (articles.length === 0 && (coinId === undefined || !Array.isArray(body.payload))) {
    throw new Error('CoinGecko news returned no usable articles.');
  }
  return articles;
}

async function fetchJson(
  label: string,
  url: string,
  signal: AbortSignal,
): Promise<unknown> {
  const body = await fetchText(label, url, 'application/json', signal);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error(`${label} returned invalid JSON.`);
  }
}

async function fetchText(
  label: string,
  url: string,
  accept: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(url, { headers: { accept }, signal });

  if (!response.ok) {
    throw new Error(`${label} returned HTTP ${response.status}.`);
  }

  const read = await readBoundedText(response, MAX_RESPONSE_BYTES, signal);
  if (!read.ok) {
    throw new Error(`${label} returned an oversized response.`);
  }
  return read.body;
}

function result(
  response: Response,
  outcome: MarketBriefingRouteResult['outcome'],
  upstreamMs?: number,
): MarketBriefingRouteResult {
  return { response, outcome, ...(upstreamMs === undefined ? {} : { upstreamMs }) };
}

function errorResponse(status: number, code: string, traceId: string): Response {
  return new Response(JSON.stringify({
    error: { code, message: 'Market news and events are unavailable.' },
    traceId,
  }), {
    status,
    headers: { ...JSON_HEADERS, 'cache-control': 'no-store' },
  });
}
