import { fetch } from 'expo/fetch';

import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { parseMarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { isSwapTokenDecimals, type SwapToken } from './stablecoinSwapTypes';
import { isSwapMint, SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH } from './swapExitQuoteProtocol';
import {
  isCoinGeckoCoinId, parseDexImageUrl, SWAP_TOKEN_CONTEXT_PATH, SWAP_TOKEN_NEWS_PATH, SWAP_TRENDING_PATH, TOKEN_NEWS_LIMIT, tokenProfileLink,
  type SwapTokenMarketCheck, type SwapTokenMarketContext, type SwapTokenPool, type SwapTokenProfile,
  type TrendingSwapPage, type TrendingSwapSource, type TrendingSwapToken,
} from './swapTokenCatalogProtocol';

const CACHE_AGE_MS = 60_000;
const cache = new Map<string, { readonly value: unknown; readonly expiresAtMs: number }>();

export async function searchSwapTokens(origin: string, query: string, signer: GatewayRequestSigner, signal: AbortSignal) {
  const result = await postSignedGatewayRequest<unknown>({
    body: { query },
    cluster: 'mainnet',
    operation: SWAP_TOKEN_SEARCH_OPERATION,
    signal,
    signer,
    timeoutMs: 6_000,
    url: new URL(SWAP_TOKEN_SEARCH_PATH, origin).toString(),
  });
  if (!Array.isArray(result)) throw new Error('Invalid token search results.');
  return parseSwapCatalogRows(result);
}

/** One screened list (see `TrendingSwapSource`); tokens that fail validation are dropped, not shown. */
export async function fetchTrendingSwapPage(origin: string, source: TrendingSwapSource, signal: AbortSignal): Promise<TrendingSwapPage> {
  const url = new URL(SWAP_TRENDING_PATH, origin);
  url.searchParams.set('source', source);
  const result = await read(url, signal) as Partial<TrendingSwapPage> | null;
  if (result?.source !== source || !Array.isArray(result.tokens)) throw new Error('Invalid swap trends.');
  return { source, tokens: parseSwapCatalogRows(result.tokens), nextPage: null };
}

export function parseSwapCatalogRows(rows: readonly unknown[]): TrendingSwapToken[] {
  return rows.filter(validSwapCatalogToken).map((token) => {
    const { jupiterVerified, priceUsd, change24hPct, mcapUsd, volume24hUsd } = token as Partial<TrendingSwapToken>;
    return {
      ...token,
      jupiterVerified: typeof jupiterVerified === 'boolean' ? jupiterVerified : null,
      priceUsd: marketFigure(priceUsd, Number.MIN_VALUE),
      change24hPct: marketFigure(change24hPct, -Infinity),
      mcapUsd: marketFigure(mcapUsd, Number.MIN_VALUE),
      volume24hUsd: marketFigure(volume24hUsd, 0),
    };
  });
}

function marketFigure(value: unknown, minimum: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum ? value : null;
}

export async function fetchSwapTokenContext(
  origin: string, mint: string, signal: AbortSignal, view?: 'snapshot',
): Promise<SwapTokenMarketContext> {
  const url = new URL(SWAP_TOKEN_CONTEXT_PATH, origin);
  url.searchParams.set('mint', mint);
  if (view === 'snapshot') url.searchParams.set('view', view);
  const value = await read(url, signal) as SwapTokenMarketContext | null;
  if (!validSwapCatalogToken(value) || value.mint !== mint || !Number.isSafeInteger(value.asOfMs) ||
      Date.now() - value.asOfMs > 180_000 || value.asOfMs > Date.now() + 60_000) {
    throw new Error('Invalid swap market context.');
  }
  if (view !== 'snapshot') return value;
  return {
    ...value,
    coinGeckoId: isCoinGeckoCoinId(value.coinGeckoId) ? value.coinGeckoId : null,
    priceUsd: unsignedDecimal(value.priceUsd),
    volume24hUsd: unsignedDecimal(value.volume24hUsd),
    liquidityUsd: unsignedDecimal(value.liquidityUsd),
    marketCapUsd: unsignedDecimal(value.marketCapUsd),
    fullyDilutedValueUsd: unsignedDecimal(value.fullyDilutedValueUsd),
    totalSupply: unsignedDecimal(value.totalSupply),
    change24hPct: typeof value.change24hPct === 'number' && Number.isFinite(value.change24hPct) &&
      Math.abs(value.change24hPct) < 1e7 ? value.change24hPct : null,
  };
}

export async function fetchSwapTokenNews(origin: string, coinId: string, signal: AbortSignal) {
  const url = new URL(SWAP_TOKEN_NEWS_PATH, origin);
  url.searchParams.set('coinId', coinId);
  const value = await read(url, signal) as { coinId?: unknown; news?: unknown } | null;
  if (value?.coinId !== coinId || !Array.isArray(value.news)) throw new Error('Invalid token news.');
  return value.news.slice(0, TOKEN_NEWS_LIMIT).map(parseMarketNewsArticle);
}

export async function fetchSwapTokenMarketCheck(
  origin: string, mint: string, signal: AbortSignal, view: 'check' | 'details' = 'check',
): Promise<SwapTokenMarketCheck> {
  const url = new URL(SWAP_TOKEN_CONTEXT_PATH, origin);
  url.searchParams.set('mint', mint);
  url.searchParams.set('view', view);
  const value = await read(url, signal) as Partial<SwapTokenMarketCheck> | null;
  if (value?.mint !== mint || !Number.isSafeInteger(value.asOfMs) ||
      typeof value.asOfMs !== 'number' || Math.abs(Date.now() - value.asOfMs) > 180_000 ||
      value.topPool === undefined || value.top10Pct === undefined) throw new Error('Invalid token check.');
  const pool = value.topPool;
  const checkedPool = typeof pool === 'object' && pool !== null ? {
    name: typeof pool.name === 'string' && pool.name.length <= 90 ? pool.name : null,
    createdAtMs: timestamp(pool.createdAtMs, value.asOfMs),
    liquidityUsd: unsignedDecimal(pool.liquidityUsd),
    buys1h: count(pool.buys1h),
    sells1h: count(pool.sells1h),
  } : null;
  const share = value.top10Pct;
  const volume = value.recentTradeVolume;
  return {
    mint, asOfMs: value.asOfMs, topPool: checkedPool,
    token: validSwapCatalogToken(value.token) && value.token.mint === mint ? value.token : null,
    mintAuthority: typeof value.mintAuthority === 'boolean' ? value.mintAuthority : null,
    freezeAuthority: typeof value.freezeAuthority === 'boolean' ? value.freezeAuthority : null,
    top10Pct: typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 100 ? share : null,
    holdersAsOfMs: timestamp(value.holdersAsOfMs, value.asOfMs),
    recentTradeVolume: volume?.fullHour === true && usdMicros(volume.buyUsdMicros) && usdMicros(volume.sellUsdMicros) ? volume : null,
    pools: Array.isArray(value.pools) ? value.pools.slice(0, 5).flatMap(poolEntry) : null,
    profile: checkedProfile(value.profile),
  };
}
const DECIMAL = /^\d{1,16}(?:\.\d{1,64})?$/u;
const HANDLE = /^[A-Za-z0-9_]{1,32}$/u;
function unsignedDecimal(value: unknown): string | null {
  return typeof value === 'string' && DECIMAL.test(value) ? value : null;
}
function shortText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
}
function poolEntry(value: unknown): SwapTokenPool[] {
  if (typeof value !== 'object' || value === null) return [];
  const pool = value as Partial<SwapTokenPool>;
  const dex = shortText(pool.dex, 40);
  if (dex === null) return [];
  return [{
    address: isSwapMint(pool.address) ? pool.address : null,
    dex,
    dexImageUrl: parseDexImageUrl(pool.dexImageUrl),
    name: shortText(pool.name, 60),
    liquidityUsd: unsignedDecimal(pool.liquidityUsd),
    volume24hUsd: unsignedDecimal(pool.volume24hUsd),
  }];
}
function checkedProfile(value: unknown): SwapTokenProfile | null {
  if (typeof value !== 'object' || value === null) return null;
  const profile = value as Partial<SwapTokenProfile>;
  const share = (input: unknown) => typeof input === 'number' && Number.isFinite(input) && input >= 0 && input <= 100 ? input : null;
  return {
    description: shortText(profile.description, 280),
    website: tokenProfileLink(profile.website),
    twitter: typeof profile.twitter === 'string' && HANDLE.test(profile.twitter) ? profile.twitter : null,
    telegram: typeof profile.telegram === 'string' && HANDLE.test(profile.telegram) ? profile.telegram : null,
    coinGeckoId: isCoinGeckoCoinId(profile.coinGeckoId) ? profile.coinGeckoId : null,
    discord: tokenProfileLink(profile.discord, 'discord'),
    farcaster: tokenProfileLink(profile.farcaster, 'farcaster'),
    zora: tokenProfileLink(profile.zora, 'zora'),
    reddit: tokenProfileLink(profile.reddit, 'reddit'),
    verified: typeof profile.verified === 'boolean' ? profile.verified : null,
    trustScore: share(profile.trustScore),
    holderCount: typeof profile.holderCount === 'number' && Number.isSafeInteger(profile.holderCount) && profile.holderCount >= 0
      ? profile.holderCount : null,
    developerPct: share(profile.developerPct),
    categories: Array.isArray(profile.categories)
      ? profile.categories.flatMap((item) => { const text = shortText(item, 24); return text === null ? [] : [text]; }).slice(0, 3) : [],
  };
}

function timestamp(value: unknown, asOfMs: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= asOfMs ? value : null;
}

function usdMicros(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,25}$/u.test(value);
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function validSwapCatalogToken(value: unknown): value is SwapToken {
  if (typeof value !== 'object' || value === null) return false;
  const token = value as Partial<SwapToken>;
  return isSwapMint(token.mint) && typeof token.symbol === 'string' && token.symbol.length > 0 &&
    token.symbol.length <= 16 && isSwapTokenDecimals(token.decimals) &&
    (token.name === undefined || typeof token.name === 'string') &&
    (token.imageUrl === null || (typeof token.imageUrl === 'string' && token.imageUrl.startsWith('https://')));
}

async function read(url: URL, signal: AbortSignal): Promise<unknown> {
  const key = url.toString();
  const entry = cache.get(key);
  if (entry !== undefined && entry.expiresAtMs > Date.now()) return entry.value;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 7_000);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    const response = await fetch(key, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (!response.ok) throw new Error('Swap market data is unavailable.');
    const value: unknown = await response.json();
    if (!controller.signal.aborted) {
      if (cache.size >= 48) cache.delete(cache.keys().next().value!);
      cache.set(key, { value, expiresAtMs: Date.now() + CACHE_AGE_MS });
    }
    return value;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
