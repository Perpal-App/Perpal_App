import {
  NEWS_PRICE_DECIMALS, NEWS_PRICE_MAX_AGE_MS, NEWS_TOKEN_LIMIT, type NewsToken,
} from '../../../src/integrations/market-data/newsTokenProtocol';

import { resolveCoinGeckoConfig, type WorkerEnv } from './env';
import { readJsonBody } from './http';
import type { BriefingArticle } from './marketBriefing';

const MAX_COIN_IDS = 60;
const MARKET_TIMEOUT_MS = 2_500;
const MAX_RESPONSE_BYTES = 128 * 1024;
const KNOWN_TOKENS = [
  { id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC' },
  { id: 'ethereum', name: 'Ethereum', symbol: 'ETH' },
  { id: 'solana', name: 'Solana', symbol: 'SOL' },
  { id: 'ripple', name: 'XRP', symbol: 'XRP' },
] as const;

export async function addNewsTokenMarkets(
  articles: readonly BriefingArticle[],
  env: WorkerEnv,
  signal: AbortSignal,
  traceId: string,
): Promise<readonly BriefingArticle[]> {
  const ids = [...new Set([
    ...KNOWN_TOKENS.map(({ id }) => id),
    ...articles.flatMap((article) => article.relatedCoinIds?.slice(0, 6) ?? []),
  ])].slice(0, MAX_COIN_IDS);
  const markets = new Map<string, NewsToken>(KNOWN_TOKENS.map((token) => [token.id, {
    ...token, priceUsd: null, change24hBps: null, observedAtMs: null,
  }]));

  if (articles.some((article) => article.relatedCoinIds?.length ||
      KNOWN_TOKENS.some((token) => mentionsToken(article, token)))) {
    try {
      const config = resolveCoinGeckoConfig(env);
      const url = new URL('/api/v3/coins/markets', config.origin);
      url.searchParams.set('vs_currency', 'usd');
      url.searchParams.set('ids', ids.join(','));
      const response = await fetch(url, {
        headers: { accept: 'application/json', ...(config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey }) },
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(MARKET_TIMEOUT_MS)]),
      });
      if (!response.ok) throw new Error(`CoinGecko markets returned HTTP ${response.status}.`);
      const body = await readJsonBody(response, MAX_RESPONSE_BYTES);
      if (!body.ok || !Array.isArray(body.payload)) throw new Error('CoinGecko markets returned invalid data.');
      const requestedIds = new Set(ids);
      for (const entry of body.payload.slice(0, MAX_COIN_IDS) as unknown[]) {
        const token = parseToken(entry, requestedIds, Date.now());
        if (token !== null) markets.set(token.id, token);
      }
    } catch (cause) {
      console.warn(JSON.stringify({ traceId, operation: 'markets.briefing.tokens', errorName: cause instanceof Error ? cause.name : 'unknown' }));
    }
  }

  return articles.map((article) => {
    const candidates = new Set([...(article.relatedCoinIds ?? []), ...KNOWN_TOKENS.map(({ id }) => id)]);
    const relatedTokens = [...candidates].flatMap((id) => {
      const token = markets.get(id);
      return token !== undefined && mentionsToken(article, token) ? [token] : [];
    }).slice(0, NEWS_TOKEN_LIMIT);
    return relatedTokens.length === 0 ? article : { ...article, relatedTokens };
  });
}

function parseToken(value: unknown, requestedIds: ReadonlySet<string>, nowMs: number): NewsToken | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const { id, name, symbol, current_price: price, price_change_percentage_24h: change, last_updated: timestamp } = raw;
  if (typeof id !== 'string' || !requestedIds.has(id) || typeof name !== 'string' ||
      name.trim().length === 0 || name.length > 80 || typeof symbol !== 'string' || !/^[a-z0-9][a-z0-9+.-]{0,14}$/iu.test(symbol)) return null;

  const atMs = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  const fresh = Number.isFinite(atMs) && atMs <= nowMs + 60_000 && nowMs - atMs < NEWS_PRICE_MAX_AGE_MS;
  const priceUsd = fresh && typeof price === 'number' && price >= 1e-18 && price < 1e15
    ? price.toFixed(NEWS_PRICE_DECIMALS) : null;
  const basisPoints = typeof change === 'number' ? Math.round(Math.abs(change) * 100) * Math.sign(change) : NaN;
  return {
    id,
    name,
    symbol: symbol.toUpperCase(),
    priceUsd,
    change24hBps: fresh && Number.isSafeInteger(basisPoints) ? basisPoints : null,
    observedAtMs: fresh ? atMs : null,
  };
}

function mentionsToken(article: BriefingArticle, token: Pick<NewsToken, 'name' | 'symbol'>): boolean {
  const copy = `${article.headline} ${article.summary ?? ''}`;
  const symbol = escapePattern(token.symbol);
  const name = escapePattern(token.name);
  return new RegExp(`\\b${symbol}\\b`, 'u').test(copy) ||
    (token.name.length > 3 && new RegExp(`\\b${name}\\b`, 'iu').test(copy));
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
