import {
  SWAP_TOKEN_CONTEXT_PATH, SWAP_TRENDING_PATH,
  type SwapTokenMarketContext, type TrendingSwapPage,
} from '../../../src/integrations/solana/swapTokenCatalogProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import type { SwapToken } from '../../../src/integrations/solana/stablecoinSwapTypes';

import { resolveCoinGeckoConfig, resolveConfig, type WorkerEnv } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { isOriginAllowed, readJsonBody } from './http';
import type { WorkerWaitUntilContext } from './marketBriefingHandler';
import type { PublicDataResult } from './publicDataRouter';
import { object, parseJupiterSwapTokens, parseSwapToken } from './swapTokenMetadata';

const CACHE_NAME = 'perpal-swap-token-catalog-v2';
const JUPITER_TRENDING_LIMIT = 100;
const SOLANA_POOLS_PER_PAGE = 20;
const MAX_UPSTREAM_BYTES = 384 * 1024;

type CatalogRequest =
  | { readonly kind: 'context'; readonly mint: string }
  | { readonly kind: 'jupiter' }
  | { readonly kind: 'solana'; readonly page: number };

export async function handleSwapTokenCatalogRequest(
  request: Request, env: WorkerEnv, context: WorkerWaitUntilContext, traceId: string,
): Promise<PublicDataResult> {
  const parsedUrl = new URL(request.url);
  const operation = parsedUrl.pathname === SWAP_TOKEN_CONTEXT_PATH ? 'swap.token_context' : 'swap.trending';
  const reject = (status: number, code: string): PublicDataResult => ({
    response: errorResponse(status, code, 'Token market data is unavailable.', traceId),
    operation, outcome: status < 500 ? 'rejected' : 'error',
  });
  if (!isOriginAllowed(request, [])) return reject(403, 'origin_not_allowed');
  if (request.method !== 'GET') return reject(405, 'method_not_allowed');
  const input = parseRequest(parsedUrl);
  if (input === null) return reject(400, 'swap_catalog_query_invalid');
  if (env.GLOBAL_RATE_LIMITER === undefined) return reject(503, 'rate_limit_unavailable');
  try {
    const canonical = new URL(parsedUrl.pathname, parsedUrl.origin);
    if (input.kind === 'context') canonical.searchParams.set('mint', input.mint);
    else {
      canonical.searchParams.set('source', input.kind);
      if (input.kind === 'solana') canonical.searchParams.set('page', String(input.page));
    }
    const cacheKey = new Request(canonical);
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached !== undefined) return { response: new Response(cached.body, cached), operation, outcome: 'ok' };

    const rate = await env.GLOBAL_RATE_LIMITER.limit({ key: `mainnet:${operation}:${input.kind}` });
    if (!rate.success) return reject(429, 'rate_limited');
    const started = performance.now();
    const result = input.kind === 'jupiter' ? await loadJupiter(env) : await loadCoinGecko(env, input);
    const response = new Response(JSON.stringify(result), {
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=60, s-maxage=90' },
    });
    context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => undefined));
    return { response, operation, outcome: 'ok', upstreamMs: performance.now() - started };
  } catch (cause) {
    console.warn('[Swap catalog]', { traceId, operation, code: cause instanceof Error ? cause.name : 'unknown' });
    return reject(502, 'swap_catalog_unavailable');
  }
}

function parseRequest(url: URL): CatalogRequest | null {
  if (url.pathname === SWAP_TOKEN_CONTEXT_PATH) {
    const mint = url.searchParams.get('mint');
    return url.searchParams.size === 1 && isSwapMint(mint) ? { kind: 'context', mint } : null;
  }
  if (url.pathname !== SWAP_TRENDING_PATH) return null;
  const source = url.searchParams.get('source');
  if (source === 'jupiter' && url.searchParams.size === 1) return { kind: 'jupiter' };
  const page = url.searchParams.get('page') ?? '1';
  return source === 'solana' && url.searchParams.size <= 2 &&
    (url.searchParams.size === 1 || url.searchParams.has('page')) &&
    /^[1-9]\d{0,8}$/u.test(page)
    ? { kind: 'solana', page: Number(page) } : null;
}

async function loadJupiter(env: WorkerEnv): Promise<TrendingSwapPage> {
  const config = resolveConfig(env).jupiter;
  if (config === null) throw new Error('Jupiter is unavailable.');
  const url = new URL('/tokens/v2/toptrending/24h', config.origin);
  url.searchParams.set('limit', String(JUPITER_TRENDING_LIMIT));
  const payload = await fetchJson(url, { 'x-api-key': config.apiKey });
  if (!Array.isArray(payload)) throw new Error('Jupiter returned invalid trending tokens.');
  return { source: 'jupiter', tokens: parseJupiterSwapTokens(payload, JUPITER_TRENDING_LIMIT), nextPage: null };
}

async function loadCoinGecko(
  env: WorkerEnv, input: Exclude<CatalogRequest, { readonly kind: 'jupiter' }>,
): Promise<TrendingSwapPage | SwapTokenMarketContext> {
  const config = resolveCoinGeckoConfig(env);
  const path = input.kind === 'context' ? `tokens/${input.mint}` : 'trending_pools';
  const url = new URL(`/api/v3/onchain/networks/solana/${path}`, config.origin);
  if (input.kind === 'solana') {
    url.searchParams.set('include', 'base_token,quote_token');
    url.searchParams.set('duration', '24h');
    url.searchParams.set('page', String(input.page));
  }
  const payload = object(await fetchJson(url, config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey }));
  if (input.kind === 'context') {
    const attributes = object(object(payload?.data)?.attributes);
    const token = parseCoinGeckoToken(attributes);
    if (token === null || token.mint !== input.mint) throw new Error('CoinGecko returned invalid token context.');
    return {
      ...token,
      priceUsd: unsignedDecimal(attributes?.price_usd),
      volume24hUsd: unsignedDecimal(object(attributes?.volume_usd)?.h24),
      asOfMs: Date.now(),
    };
  }

  if (!Array.isArray(payload?.data)) throw new Error('CoinGecko returned invalid trending pools.');
  const included = new Map<string, SwapToken>();
  for (const entry of Array.isArray(payload.included) ? payload.included : []) {
    const resource = object(entry);
    const token = parseCoinGeckoToken(object(resource?.attributes));
    if (resource?.type === 'token' && typeof resource.id === 'string' && token !== null) included.set(resource.id, token);
  }
  const tokens = new Map<string, SwapToken>();
  for (const entry of payload.data.slice(0, SOLANA_POOLS_PER_PAGE)) {
    const relationships = object(object(entry)?.relationships);
    for (const side of ['base_token', 'quote_token'] as const) {
      const id = object(object(relationships?.[side])?.data)?.id;
      const token = typeof id === 'string' ? included.get(id) : undefined;
      if (token !== undefined && !tokens.has(token.mint)) tokens.set(token.mint, token);
    }
  }
  return {
    source: 'solana', tokens: Array.from(tokens.values()),
    nextPage: payload.data.length === SOLANA_POOLS_PER_PAGE ? input.page + 1 : null,
  };
}

function parseCoinGeckoToken(value: Record<string, unknown> | null) {
  if (value === null) return null;
  return parseSwapToken(value.address, value.symbol, value.name, value.image_url, value.decimals);
}

function unsignedDecimal(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(value) ? value : null;
}

async function fetchJson(url: URL, authentication: Record<string, string>): Promise<unknown> {
  const upstream = await fetch(url, {
    headers: { ...authentication, accept: 'application/json' },
    redirect: 'manual', signal: AbortSignal.timeout(5_000),
  });
  if (!upstream.ok) throw new Error(`Token upstream HTTP ${upstream.status}.`);
  const read = await readJsonBody(upstream, MAX_UPSTREAM_BYTES);
  if (!read.ok) throw new Error('Token upstream response is invalid.');
  return read.payload;
}
