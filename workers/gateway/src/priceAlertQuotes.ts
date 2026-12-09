import {
  alertObject, alertPrice, MAX_SAMPLE_AGE_MS, parseAlertQuote, REFERENCE_ASSETS, type AlertQuote,
} from '../../../src/integrations/price-alerts/protocol';
import { resolveCoinGeckoConfig, type WorkerEnv } from './env';
import { readJsonBody } from './http';

type Config = ReturnType<typeof resolveCoinGeckoConfig>;
const MAX_PRICE_BYTES = 96 * 1024;
const MAX_TRADE_BYTES = 384 * 1024;
const COIN_IDS = new Set<string>(REFERENCE_ASSETS.map((asset) => asset.id));

function decimal(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const exponent = /^(\d)(?:\.(\d+))?e-(\d{1,2})$/iu.exec(value);
  if (exponent === null) return alertPrice(value);
  const places = Number(exponent[3]);
  return places > 0 && places <= 30
    ? alertPrice(`0.${'0'.repeat(places - 1)}${exponent[1]}${exponent[2] ?? ''}`) : null;
}

async function priceJson(
  config: Config, path: string, query: Record<string, string>, maxBytes = MAX_PRICE_BYTES, preserveUsd = false,
) {
  const url = new URL(path, config.origin);
  url.search = new URLSearchParams(query).toString();
  const response = await fetch(url, {
    headers: { accept: 'application/json', ...(config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey }) },
    redirect: 'manual',
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new PriceSourceError(`http_${response.status}`);
  const read = await readJsonBody(response, maxBytes);
  if (!read.ok) throw new PriceSourceError(read.code);
  if (!preserveUsd) return alertObject(read.payload);
  // Preserve CoinGecko's decimal precision before comparing with user-entered targets.
  return alertObject(JSON.parse(read.body, (key, value: unknown, context?: { source?: string }) =>
    (key === 'usd' || key === 'usd_24h_change') && typeof value === 'number' ? context?.source ?? null : value));
}

class PriceSourceError extends Error {
  constructor(readonly code: string) {
    super('CoinGecko prices unavailable.');
  }
}

function sourceStatus(result: PromiseSettledResult<unknown>): string {
  if (result.status === 'fulfilled') return 'ok';
  const error: unknown = result.reason;
  if (error instanceof PriceSourceError) return error.code;
  if (error instanceof SyntaxError) return 'invalid_json';
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout';
  return 'fetch_failed';
}
export function freshAlertQuote(quote: AlertQuote | null, now = Date.now()): quote is AlertQuote {
  return quote !== null && quote.observedAtMs <= now && now - quote.observedAtMs <= MAX_SAMPLE_AGE_MS;
}

export async function loadLastTradePrices(env: WorkerEnv, mints: readonly string[]): Promise<Map<string, AlertQuote>> {
  const quotes = new Map<string, AlertQuote>();
  if (mints.length === 0) return quotes;
  const config = resolveCoinGeckoConfig(env);
  const settled = await Promise.allSettled(mints.map(async (mint) => {
    const result = await priceJson(config, `/api/v3/onchain/networks/solana/tokens/${mint}/trades`, {}, MAX_TRADE_BYTES);
    if (!Array.isArray(result?.data)) throw new PriceSourceError('invalid_trade_data');
    let newest: AlertQuote | null = null;
    for (const item of result.data) {
      const trade = alertObject(alertObject(item)?.attributes);
      if (trade === null || trade.is_anomalous !== false || typeof trade.block_timestamp !== 'string') continue;
      const price = trade.from_token_address === mint ? trade.price_from_in_usd
        : trade.to_token_address === mint ? trade.price_to_in_usd : null;
      const quote = parseAlertQuote({
        price: decimal(price), observedAtMs: Date.parse(trade.block_timestamp), change24h: null, feed: 'last-trade',
      });
      if (freshAlertQuote(quote) && (newest === null || quote.observedAtMs > newest.observedAtMs)) newest = quote;
    }
    return { mint, quote: newest };
  }));
  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value.quote !== null) quotes.set(result.value.mint, result.value.quote);
  }
  if (quotes.size < mints.length) {
    console.warn('[Price alerts]', { event: 'price_trade_unverified', resolved: quotes.size, sources: settled.map(sourceStatus) });
  }
  return quotes;
}

function sample(price: unknown, time: unknown, change24h: unknown): AlertQuote | null {
  const seconds = typeof time === 'string' && /^\d{1,12}$/u.test(time) ? Number(time) : time;
  const quote = parseAlertQuote({
    price: decimal(price),
    observedAtMs: typeof seconds === 'number' ? seconds * 1000 : null,
    change24h,
  });
  return freshAlertQuote(quote) ? quote : null;
}

async function loadOnchainPrices(config: Config, mints: readonly string[]): Promise<Map<string, AlertQuote>> {
  const quotes = new Map<string, AlertQuote>();
  if (mints.length === 0) return quotes;
  const batch = await priceJson(config, `/api/v3/onchain/simple/networks/solana/token_price/${mints.join(',')}`, {
    include_24hr_price_change: 'true',
  });
  const attributes = alertObject(alertObject(batch?.data)?.attributes);
  const prices = alertObject(attributes?.token_prices);
  const times = alertObject(attributes?.last_trade_timestamp);
  const moves = alertObject(attributes?.h24_price_change_percentage);
  for (const key of mints) {
    const quote = sample(prices?.[key], times?.[key], moves?.[key]);
    if (quote !== null) quotes.set(key, quote);
  }
  return quotes;
}

export async function loadAlertPrices(env: WorkerEnv, keys: readonly string[]): Promise<Map<string, AlertQuote>> {
  if (keys.length === 0) return new Map();
  const config = resolveCoinGeckoConfig(env);
  const coins = keys.filter((key) => COIN_IDS.has(key));
  const mints = keys.filter((key) => !COIN_IDS.has(key));
  const [coinResult, mintResult] = await Promise.allSettled([
    coins.length === 0 ? null : priceJson(config, '/api/v3/simple/price', {
      ids: coins.join(','), vs_currencies: 'usd', precision: 'full', include_last_updated_at: 'true', include_24hr_change: 'true',
    }, MAX_PRICE_BYTES, true),
    loadOnchainPrices(config, mints),
  ]);
  const quotes = new Map<string, AlertQuote>();
  if (coinResult.status === 'fulfilled') {
    for (const key of coins) {
      const coin = alertObject(coinResult.value?.[key]);
      const quote = sample(coin?.usd, coin?.last_updated_at, coin?.usd_24h_change);
      if (quote !== null) quotes.set(key, quote);
    }
  }
  if (mintResult.status === 'fulfilled') {
    for (const [key, quote] of mintResult.value) quotes.set(key, quote);
  }
  if (coinResult.status === 'rejected' || mintResult.status === 'rejected') {
    console.warn('[Price alerts]', { event: 'price_source_unavailable', reference: sourceStatus(coinResult), onchain: sourceStatus(mintResult) });
  }
  return quotes;
}
