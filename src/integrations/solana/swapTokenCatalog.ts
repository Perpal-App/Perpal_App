import { fetch } from 'expo/fetch';

import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { isSwapTokenDecimals, type SwapToken } from './stablecoinSwapTypes';
import { isSwapMint, SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH } from './swapExitQuoteProtocol';
import {
  SWAP_TOKEN_CONTEXT_PATH, SWAP_TRENDING_PATH,
  type SwapTokenMarketCheck, type SwapTokenMarketContext, type TrendingSwapPage, type TrendingSwapSource, type TrendingSwapToken,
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
    const { priceUsd, change24hPct, mcapUsd, volume24hUsd } = token as Partial<TrendingSwapToken>;
    return {
      ...token,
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

export async function fetchSwapTokenContext(origin: string, mint: string, signal: AbortSignal): Promise<SwapTokenMarketContext> {
  const url = new URL(SWAP_TOKEN_CONTEXT_PATH, origin);
  url.searchParams.set('mint', mint);
  const value = await read(url, signal) as SwapTokenMarketContext | null;
  if (!validSwapCatalogToken(value) || value.mint !== mint || !Number.isSafeInteger(value.asOfMs) ||
      Date.now() - value.asOfMs > 180_000 || value.asOfMs > Date.now() + 60_000) {
    throw new Error('Invalid swap market context.');
  }
  return value;
}

export async function fetchSwapTokenMarketCheck(origin: string, mint: string, signal: AbortSignal): Promise<SwapTokenMarketCheck> {
  const url = new URL(SWAP_TOKEN_CONTEXT_PATH, origin);
  url.searchParams.set('mint', mint);
  url.searchParams.set('view', 'check');
  const value = await read(url, signal) as Partial<SwapTokenMarketCheck> | null;
  if (value?.mint !== mint || !Number.isSafeInteger(value.asOfMs) ||
      typeof value.asOfMs !== 'number' || Math.abs(Date.now() - value.asOfMs) > 180_000 ||
      value.topPool === undefined || value.top10Pct === undefined) throw new Error('Invalid token check.');
  const pool = value.topPool;
  const checkedPool = typeof pool === 'object' && pool !== null ? {
    createdAtMs: typeof pool.createdAtMs === 'number' && Number.isSafeInteger(pool.createdAtMs) &&
      pool.createdAtMs > 0 && pool.createdAtMs <= value.asOfMs ? pool.createdAtMs : null,
    liquidityUsd: typeof pool.liquidityUsd === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(pool.liquidityUsd)
      ? pool.liquidityUsd : null,
    buys1h: count(pool.buys1h),
    sells1h: count(pool.sells1h),
  } : null;
  const share = value.top10Pct;
  return { mint, asOfMs: value.asOfMs, topPool: checkedPool,
    top10Pct: typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 100 ? share : null };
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
