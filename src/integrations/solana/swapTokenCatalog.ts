import { fetch } from 'expo/fetch';

import { isSwapTokenDecimals, type SwapToken } from './stablecoinSwapTypes';
import { isSwapMint } from './swapExitQuoteProtocol';
import {
  SWAP_TOKEN_CONTEXT_PATH, SWAP_TRENDING_PATH,
  type SwapTokenMarketContext, type TrendingSwapPage, type TrendingSwapSource,
} from './swapTokenCatalogProtocol';

const CACHE_AGE_MS = 60_000;
const cache = new Map<string, { readonly value: unknown; readonly expiresAtMs: number }>();

export async function fetchTrendingSwapPage(origin: string, source: TrendingSwapSource, page: number, signal: AbortSignal): Promise<TrendingSwapPage> {
  const url = new URL(SWAP_TRENDING_PATH, origin);
  url.searchParams.set('source', source);
  if (source === 'solana') url.searchParams.set('page', String(page));
  const result = await read(url, signal) as Partial<TrendingSwapPage> | null;
  if (result?.source !== source || !Array.isArray(result.tokens) ||
      (result.nextPage !== null && (source !== 'solana' || result.nextPage !== page + 1))) {
    throw new Error('Invalid swap trends.');
  }
  return { source, tokens: result.tokens.filter(validSwapCatalogToken), nextPage: result.nextPage };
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

export function validSwapCatalogToken(value: unknown): value is SwapToken {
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
