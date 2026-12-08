import {
  isCoinGeckoCoinId, SWAP_TOKEN_CONTEXT_PATH, SWAP_TOKEN_NEWS_PATH, SWAP_TRENDING_PATH, TRENDING_SWAP_SOURCES,
  type SwapTokenMarketCheck, type SwapTokenMarketContext, type TrendingSwapPage, type TrendingSwapSource, type TrendingSwapToken,
} from '../../../src/integrations/solana/swapTokenCatalogProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import type { SwapToken } from '../../../src/integrations/solana/stablecoinSwapTypes';

import { resolveCoinGeckoConfig, resolveConfig, type GatewayConfig, type WorkerEnv } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { isOriginAllowed, readJsonBody } from './http';
import { selectTokenNews } from './marketBriefing';
import { fetchCoinGeckoNews, type WorkerWaitUntilContext } from './marketBriefingHandler';
import type { PublicDataResult } from './publicDataRouter';
import { screenJupiterToken } from './jupiterTokenScreen';
import { object, parseJupiterSwapTokens, parseSwapToken } from './swapTokenMetadata';
import { enrichSwapTokenProfile, parseSwapTokenProfile } from './swapTokenProfile';

const CACHE_NAME = 'perpal-swap-token-catalog-v5';
const CONTEXT_CACHE_NAME = 'perpal-swap-token-context-v6';
/** Jupiter's maximum per category request; the screen then drops most of them. */
const JUPITER_CATEGORY_LIMIT = 100;
/** The most rows a list shows. */
const LIST_LIMIT = 30;
const SOLANA_POOLS_PER_PAGE = 20;
const MEME_PAGES = [1, 2] as const;
const MAX_UPSTREAM_BYTES = 384 * 1024;

type CatalogRequest =
  | { readonly kind: 'context'; readonly mint: string; readonly view: 'check' | 'details' | 'snapshot' | null }
  | { readonly kind: 'news'; readonly coinId: string }
  | { readonly kind: 'list'; readonly source: TrendingSwapSource | 'jupiter' }
  | { readonly kind: 'solana'; readonly page: number };

type LegacySwapPage = {
  readonly source: 'jupiter' | 'solana';
  readonly tokens: readonly SwapToken[];
  readonly nextPage: number | null;
};

export async function handleSwapTokenCatalogRequest(
  request: Request, env: WorkerEnv, context: WorkerWaitUntilContext, traceId: string,
): Promise<PublicDataResult> {
  const parsedUrl = new URL(request.url);
  const operation = parsedUrl.pathname === SWAP_TOKEN_NEWS_PATH ? 'swap.token_news'
    : parsedUrl.pathname === SWAP_TOKEN_CONTEXT_PATH ? 'swap.token_context' : 'swap.trending';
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
    if (input.kind === 'context') {
      canonical.searchParams.set('mint', input.mint);
      if (input.view !== null) canonical.searchParams.set('view', input.view);
    } else if (input.kind === 'news') {
      canonical.searchParams.set('coinId', input.coinId);
    } else {
      canonical.searchParams.set('source', input.kind === 'list' ? input.source : 'solana');
      if (input.kind === 'solana') canonical.searchParams.set('page', String(input.page));
    }
    const cacheKey = new Request(canonical);
    const cache = await caches.open(input.kind === 'context' || input.kind === 'news' ? CONTEXT_CACHE_NAME : CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached !== undefined) return { response: new Response(cached.body, cached), operation, outcome: 'ok' };

    const rateScope = input.kind === 'context' && (input.view === 'details' || input.view === 'snapshot')
      ? input.view : input.kind === 'list' ? input.source : input.kind;
    const rate = await env.GLOBAL_RATE_LIMITER.limit({ key: `mainnet:${operation}:${rateScope}` });
    if (!rate.success) return reject(429, 'rate_limited');
    const started = performance.now();
    const result = input.kind === 'list' ? await loadJupiterList(env, input.source) : await loadCoinGecko(env, input, context);
    const cacheControl = input.kind === 'news' ? 'public, max-age=120, s-maxage=300' : 'public, max-age=60, s-maxage=90';
    const response = new Response(JSON.stringify(result), {
      headers: { ...JSON_HEADERS, 'cache-control': cacheControl },
    });
    context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => undefined));
    return { response, operation, outcome: 'ok', upstreamMs: performance.now() - started };
  } catch (cause) {
    console.warn('[Swap catalog]', { traceId, operation, code: cause instanceof Error ? cause.name : 'unknown' });
    return reject(502, 'swap_catalog_unavailable');
  }
}

function parseRequest(url: URL): CatalogRequest | null {
  if (url.pathname === SWAP_TOKEN_NEWS_PATH) {
    const coinId = url.searchParams.get('coinId');
    return url.searchParams.size === 1 && isCoinGeckoCoinId(coinId) ? { kind: 'news', coinId } : null;
  }
  if (url.pathname === SWAP_TOKEN_CONTEXT_PATH) {
    const mint = url.searchParams.get('mint');
    const view = url.searchParams.get('view');
    return (view === null || view === 'check' || view === 'details' || view === 'snapshot') &&
      url.searchParams.size === (view === null ? 1 : 2) && isSwapMint(mint) ? { kind: 'context', mint, view } : null;
  }
  if (url.pathname !== SWAP_TRENDING_PATH) return null;
  const source = url.searchParams.get('source');
  if (source === 'solana') {
    const page = url.searchParams.get('page') ?? '1';
    return url.searchParams.size === (url.searchParams.has('page') ? 2 : 1) && /^[1-9]\d{0,8}$/u.test(page)
      ? { kind: 'solana', page: Number(page) } : null;
  }
  if (url.searchParams.size !== 1) return null;
  const list = source === 'jupiter' ? source : TRENDING_SWAP_SOURCES.find((option) => option === source);
  return list === undefined ? null : { kind: 'list', source: list };
}
async function loadJupiterList(
  env: WorkerEnv, source: TrendingSwapSource | 'jupiter',
): Promise<TrendingSwapPage | LegacySwapPage> {
  const config = resolveConfig(env).jupiter;
  if (config === null) throw new Error('Jupiter is unavailable.');
  if (source === 'memes') {
    return { source, tokens: await loadTrendingMemecoins(env, config), nextPage: null };
  }
  const category = source === 'traded' ? 'toptraded' : 'toptrending';
  const url = new URL(`/tokens/v2/${category}/24h`, config.origin);
  url.searchParams.set('limit', String(JUPITER_CATEGORY_LIMIT));
  const entries = await fetchJson(url, { 'x-api-key': config.apiKey });
  if (!Array.isArray(entries)) throw new Error('Jupiter returned an invalid token list.');
  if (source === 'jupiter') {
    return { source, tokens: parseJupiterSwapTokens(entries, JUPITER_CATEGORY_LIMIT), nextPage: null };
  }
  return { source, tokens: [...screenJupiterList(entries, false).values()].slice(0, LIST_LIMIT), nextPage: null };
}

async function loadTrendingMemecoins(
  env: WorkerEnv, jupiter: NonNullable<GatewayConfig['jupiter']>,
): Promise<TrendingSwapToken[]> {
  const config = resolveCoinGeckoConfig(env);
  const headers = config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey };
  const signal = AbortSignal.timeout(5_000);
  const discoverySignal = AbortSignal.any([signal, AbortSignal.timeout(3_000)]);
  const [solana, memePools] = await Promise.allSettled([
    loadSolanaMemePools(config.origin, headers, discoverySignal),
    Promise.all(MEME_PAGES.map(async (page) => {
      const url = new URL('/api/v3/onchain/categories/meme/pools', config.origin);
      url.searchParams.set('sort', 'h24_trending');
      url.searchParams.set('page', String(page));
      const payload = object(await fetchJson(url, headers, discoverySignal));
      if (!Array.isArray(payload?.data)) throw new Error('CoinGecko returned invalid meme pools.');
      return memePoolRanks(payload.data.slice(0, SOLANA_POOLS_PER_PAGE));
    })),
  ]);
  if (solana.status === 'rejected' && memePools.status === 'rejected') throw solana.reason;
  const ranked = new Map(solana.status === 'fulfilled' ? solana.value : []);
  for (const page of memePools.status === 'fulfilled' ? memePools.value : []) {
    for (const [mint, cap] of page) if (ranked.get(mint) == null) ranked.set(mint, cap);
  }
  if (ranked.size === 0) return [];

  const url = new URL('/tokens/v2/search', jupiter.origin);
  url.searchParams.set('query', [...ranked.keys()].join(','));
  const matches = await fetchJson(url, { 'x-api-key': jupiter.apiKey }, signal);
  if (!Array.isArray(matches)) throw new Error('Jupiter returned an invalid mint list.');
  const screened = screenJupiterList(matches, true);
  const tokens: TrendingSwapToken[] = [];
  for (const [mint, cap] of ranked) {
    const token = screened.get(mint);
    if (token !== undefined) tokens.push({ ...token, mcapUsd: token.mcapUsd ?? cap });
    if (tokens.length === LIST_LIMIT) break;
  }
  return tokens;
}

async function loadSolanaMemePools(origin: string, headers: Record<string, string>, signal: AbortSignal) {
  const category = new URL('/api/v3/coins/markets', origin);
  category.search = new URLSearchParams({
    vs_currency: 'usd', category: 'solana-meme-coins', order: 'volume_desc', per_page: '150',
  }).toString();
  const [coins, ...pages] = await Promise.all([
    fetchJson(category, headers, signal),
    ...MEME_PAGES.map((page) => {
      const url = new URL('/api/v3/onchain/networks/solana/trending_pools', origin);
      url.search = new URLSearchParams({ include: 'base_token', duration: '24h', page: String(page) }).toString();
      return fetchJson(url, headers, signal);
    }),
  ]);
  if (!Array.isArray(coins)) throw new Error('CoinGecko returned an invalid Solana meme category.');
  const coinIds = new Set(coins.map((coin) => object(coin)?.id).filter((id) => typeof id === 'string'));
  const ranked = new Map<string, number | null>();
  for (const page of pages) {
    const data = object(page);
    if (!Array.isArray(data?.data) || !Array.isArray(data.included)) throw new Error('CoinGecko returned invalid Solana trends.');
    const members = new Set<string>();
    for (const entry of data.included) {
      const resource = object(entry);
      const id = object(resource?.attributes)?.coingecko_coin_id;
      if (resource?.type === 'token' && typeof resource.id === 'string' && typeof id === 'string' && coinIds.has(id)) {
        members.add(resource.id);
      }
    }
    for (const [mint, cap] of memePoolRanks(data.data.slice(0, SOLANA_POOLS_PER_PAGE), members)) {
      if (ranked.get(mint) == null) ranked.set(mint, cap);
    }
  }
  return ranked;
}

function memePoolRanks(entries: readonly unknown[], members?: ReadonlySet<string>) {
  const ranked = new Map<string, number | null>();
  for (const entry of entries) {
    const pool = object(entry);
    const base = object(object(object(pool?.relationships)?.base_token)?.data);
    if (base?.type !== 'token' || typeof base.id !== 'string' || !base.id.startsWith('solana_') ||
      (members !== undefined && !members.has(base.id))) continue;
    const mint = base.id.slice('solana_'.length);
    if (!isSwapMint(mint) || ranked.get(mint) != null) continue;
    const cap = Number(unsignedDecimal(object(pool?.attributes)?.market_cap_usd));
    ranked.set(mint, cap > 0 ? cap : null);
  }
  return ranked;
}

function screenJupiterList(entries: readonly unknown[], fixedSupply: boolean) {
  const tokens = new Map<string, TrendingSwapToken>();
  for (const entry of entries) {
    const token = screenJupiterToken(entry, fixedSupply);
    if (token !== null && !tokens.has(token.mint)) tokens.set(token.mint, token);
  }
  return tokens;
}

async function loadCoinGecko(
  env: WorkerEnv, input: Exclude<CatalogRequest, { readonly kind: 'list' }>, context: WorkerWaitUntilContext,
) {
  if (input.kind === 'news') {
    const now = Date.now();
    const articles = await fetchCoinGeckoNews(env, now, AbortSignal.timeout(4_000), input.coinId);
    const news = selectTokenNews(articles, input.coinId, now).map(({ relatedCoinIds: _ids, ...article }) => article);
    return { coinId: input.coinId, news };
  }
  const config = resolveCoinGeckoConfig(env);
  const headers = config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey };
  if (input.kind === 'context' && (input.view === 'check' || input.view === 'details')) {
    return readTokenMarketCheck(config.origin, headers, input.mint, input.view === 'details', context);
  }
  const path = input.kind === 'context' ? `tokens/${input.mint}` : 'trending_pools';
  const url = new URL(`/api/v3/onchain/networks/solana/${path}`, config.origin);
  if (input.kind === 'solana') {
    url.searchParams.set('include', 'base_token,quote_token');
    url.searchParams.set('duration', '24h');
    url.searchParams.set('page', String(input.page));
  }
  const payload = object(await fetchJson(url, headers));
  if (input.kind === 'solana') return parseTrendingPools(payload, input.page);
  const attributes = object(object(payload?.data)?.attributes);
  const token = parseCoinGeckoToken(attributes);
  if (token === null || token.mint !== input.mint) throw new Error('CoinGecko returned invalid token context.');
  return {
    ...token,
    priceUsd: unsignedDecimal(attributes?.price_usd),
    volume24hUsd: unsignedDecimal(object(attributes?.volume_usd)?.h24),
    liquidityUsd: unsignedDecimal(attributes?.total_reserve_in_usd),
    ...(input.view === 'snapshot' ? {
      coinGeckoId: isCoinGeckoCoinId(attributes?.coingecko_coin_id) ? attributes.coingecko_coin_id : null,
      marketCapUsd: unsignedDecimal(attributes?.market_cap_usd),
      fullyDilutedValueUsd: unsignedDecimal(attributes?.fdv_usd),
      totalSupply: unsignedDecimal(attributes?.normalized_total_supply),
    } : {}),
    asOfMs: Date.now(),
  } satisfies SwapTokenMarketContext;
}

async function readTokenMarketCheck(
  origin: string, headers: Record<string, string>, mint: string, includeRecentTrades: boolean, context: WorkerWaitUntilContext,
): Promise<SwapTokenMarketCheck> {
  const token = `/api/v3/onchain/networks/solana/tokens/${mint}`;
  const signal = AbortSignal.timeout(5_000);
  const [pools, info] = await Promise.allSettled([
    fetchJson(poolsUrl(origin, token, includeRecentTrades), headers, signal).then(async (value) => {
      const top = deepestTrackedPool(object(value)?.data, mint);
      const list = includeRecentTrades ? poolList(object(value), mint) : null;
      const address = top?.pool.address;
      const recentTradeVolume = includeRecentTrades && isSwapMint(address)
        ? await readRecentTradeVolume(origin, headers, address, mint, signal).catch(() => null)
        : null;
      return { top, recentTradeVolume, list };
    }),
    fetchJson(new URL(`${token}/info`, origin), headers, signal).then(async (value) => {
      const details = object(object(object(value)?.data)?.attributes);
      const verified = details?.address === mint ? details : null;
      const holders = object(verified?.holders);
      const profile = includeRecentTrades && verified !== null ? parseSwapTokenProfile(verified, holders) : null;
      return {
        verified,
        holders,
        profile: profile === null ? null : await enrichSwapTokenProfile({ context, headers, mint, origin, profile, signal }).catch(() => profile),
      };
    }),
  ]);
  if (pools.status === 'rejected' && info.status === 'rejected') throw new Error('Token check is unavailable.');
  const top = pools.status === 'fulfilled' ? pools.value.top : null;
  const pool = top?.pool ?? null;
  const hour = object(object(pool?.transactions)?.h1);
  const verified = info.status === 'fulfilled' ? info.value.verified : null;
  const holders = info.status === 'fulfilled' ? info.value.holders : null;
  const share = object(holders?.distribution_percentage)?.top_10;
  const top10 = typeof share === 'number' ? share : Number(unsignedDecimal(share) ?? NaN);
  const now = Date.now();
  return {
    mint,
    asOfMs: now,
    token: parseCoinGeckoToken(verified),
    mintAuthority: authority(verified?.mint_authority),
    freezeAuthority: authority(verified?.freeze_authority),
    topPool: pool === null ? null : {
      name: typeof pool.name === 'string' ? pool.name.trim().slice(0, 90) || null : null,
      createdAtMs: pastTimestamp(pool.pool_created_at, now),
      liquidityUsd: unsignedDecimal(pool.reserve_in_usd),
      buys1h: nonnegativeCount(top?.isBase ? hour?.buys : hour?.sells),
      sells1h: nonnegativeCount(top?.isBase ? hour?.sells : hour?.buys),
    },
    top10Pct: Number.isFinite(top10) && top10 >= 0 && top10 <= 100 ? top10 : null,
    holdersAsOfMs: pastTimestamp(holders?.last_updated, now),
    ...(includeRecentTrades ? {
      recentTradeVolume: pools.status === 'fulfilled' ? pools.value.recentTradeVolume : null,
      pools: pools.status === 'fulfilled' ? pools.value.list : null,
      profile: info.status === 'fulfilled' ? info.value.profile : null,
    } : {}),
  };
}

/** The token's pools; the details view also asks for each pool's DEX, for its display name. */
function poolsUrl(origin: string, token: string, withDex: boolean): URL {
  const url = new URL(`${token}/pools`, origin);
  if (withDex) url.searchParams.set('include', 'dex');
  return url;
}

/** The deepest five pools that trade this token, each with its DEX's name, deepest first. */
function poolList(payload: Record<string, unknown> | null, mint: string) {
  const tokenId = `solana_${mint}`;
  const dexNames = new Map<string, string>();
  for (const entry of Array.isArray(payload?.included) ? payload.included : []) {
    const item = object(entry);
    const name = object(item?.attributes)?.name;
    if (item?.type === 'dex' && typeof item.id === 'string' && typeof name === 'string') dexNames.set(item.id, name.trim().slice(0, 40));
  }
  const pools = new Map<string, {
    address: string; dex: string; name: string | null; liquidityUsd: string | null; volume24hUsd: string | null; reserve: number;
  }>();
  for (const entry of Array.isArray(payload?.data) ? payload.data : []) {
    const candidate = object(entry);
    const pairs = object(candidate?.relationships);
    const trades = object(object(pairs?.base_token)?.data)?.id === tokenId || object(object(pairs?.quote_token)?.data)?.id === tokenId;
    const attributes = object(candidate?.attributes);
    const dexId = object(object(pairs?.dex)?.data)?.id;
    if (!trades || attributes === null || typeof dexId !== 'string' || !isSwapMint(attributes.address) || pools.has(attributes.address)) continue;
    const liquidityUsd = unsignedDecimal(attributes.reserve_in_usd);
    pools.set(attributes.address, {
      address: attributes.address,
      dex: dexNames.get(dexId) ?? dexId.slice(0, 40),
      name: typeof attributes.name === 'string' ? attributes.name.trim().slice(0, 60) || null : null,
      liquidityUsd,
      volume24hUsd: unsignedDecimal(object(attributes.volume_usd)?.h24),
      reserve: Number(liquidityUsd ?? 0),
    });
  }
  return [...pools.values()].sort((a, b) => b.reserve - a.reserve).slice(0, 5)
    .map(({ reserve: _reserve, ...pool }) => pool);
}

function deepestTrackedPool(entries: unknown, mint: string) {
  const tokenId = `solana_${mint}`;
  // The deepest pool that trades this token, not the first one listed: the list's own order favours
  // recent volume, which put a pool opened that day, with a trade or two, in front of SOL's main pools.
  let top: { readonly pool: Record<string, unknown>; readonly isBase: boolean; readonly reserve: number } | null = null;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const candidate = object(entry);
    const pairs = object(candidate?.relationships);
    const isBase = object(object(pairs?.base_token)?.data)?.id === tokenId;
    const isQuote = object(object(pairs?.quote_token)?.data)?.id === tokenId;
    const attributes = object(candidate?.attributes);
    const reserve = Number(unsignedDecimal(attributes?.reserve_in_usd) ?? NaN);
    if ((!isBase && !isQuote) || attributes === null || !Number.isFinite(reserve)) continue;
    if (top === null || reserve > top.reserve) top = { pool: attributes, isBase, reserve };
  }
  return top;
}

async function readRecentTradeVolume(origin: string, headers: Record<string, string>, pool: string, mint: string, signal: AbortSignal) {
  const url = new URL(`/api/v3/onchain/networks/solana/pools/${pool}/trades`, origin);
  url.searchParams.set('token', mint);
  const entries = object(await fetchJson(url, headers, signal))?.data;
  if (!Array.isArray(entries)) return null;
  const now = Date.now();
  let buys = 0n;
  let sells = 0n;
  let observed = false;
  for (const entry of entries.slice(0, 300)) {
    const trade = object(object(entry)?.attributes);
    const timestamp = pastTimestamp(trade?.block_timestamp, now);
    if (timestamp === null || now - timestamp > 3_600_000 || trade?.is_anomalous === true) continue;
    const from = trade?.from_token_address;
    const to = trade?.to_token_address;
    if (!isSwapMint(from) || !isSwapMint(to) || from === to) continue;
    const buy = to === mint;
    const sell = from === mint;
    const volume = unsignedDecimal(trade?.volume_in_usd);
    if ((!buy && !sell) || volume === null) continue;
    const [whole, fraction = ''] = volume.split('.');
    const micros = BigInt(`${whole}${fraction.slice(0, 6).padEnd(6, '0')}`);
    if (buy) buys += micros;
    else sells += micros;
    observed = true;
  }
  return observed ? { buyUsdMicros: buys.toString(), sellUsdMicros: sells.toString() } : null;
}

function authority(value: unknown): boolean | null {
  return value === 'yes' ? true : value === 'no' ? false : null;
}

function pastTimestamp(value: unknown, now: number): number | null {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isSafeInteger(time) && time > 0 && time <= now ? time : null;
}

function nonnegativeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseTrendingPools(payload: Record<string, unknown> | null, page: number): LegacySwapPage {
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
    source: 'solana',
    tokens: Array.from(tokens.values()),
    nextPage: payload.data.length === SOLANA_POOLS_PER_PAGE ? page + 1 : null,
  };
}

function parseCoinGeckoToken(value: Record<string, unknown> | null) {
  if (value === null) return null;
  return parseSwapToken(value.address, value.symbol, value.name, value.image_url, value.decimals);
}

function unsignedDecimal(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(value) ? value : null;
}

async function fetchJson(
  url: URL, authentication: Record<string, string>, signal = AbortSignal.timeout(5_000),
): Promise<unknown> {
  const upstream = await fetch(url, {
    headers: { ...authentication, accept: 'application/json' },
    redirect: 'manual', signal,
  });
  if (!upstream.ok) throw new Error(`Token upstream HTTP ${upstream.status}.`);
  const read = await readJsonBody(upstream, MAX_UPSTREAM_BYTES);
  if (!read.ok) throw new Error('Token upstream response is invalid.');
  return read.payload;
}
