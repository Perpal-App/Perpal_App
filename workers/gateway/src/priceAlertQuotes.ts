import {
  alertObject, alertPrice, MAX_SAMPLE_AGE_MS, parseAlertQuote, REFERENCE_ASSETS, type AlertQuote,
} from '../../../src/integrations/price-alerts/protocol';
import { resolveCoinGeckoConfig, type WorkerEnv } from './env';

type Config = ReturnType<typeof resolveCoinGeckoConfig>;
const MAX_PRICE_BYTES = 96 * 1024;
const COIN_IDS = new Set<string>(REFERENCE_ASSETS.map((asset) => asset.id));

function decimal(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const exponent = /^(\d)(?:\.(\d+))?e-(\d{1,2})$/iu.exec(value);
  if (exponent === null) return alertPrice(value);
  const places = Number(exponent[3]);
  return places > 0 && places <= 30
    ? alertPrice(`0.${'0'.repeat(places - 1)}${exponent[1]}${exponent[2] ?? ''}`) : null;
}

async function priceJson(config: Config, path: string, query: Record<string, string>) {
  const url = new URL(path, config.origin);
  url.search = new URLSearchParams(query).toString();
  const response = await fetch(url, {
    headers: config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey },
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error('CoinGecko prices unavailable.');
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error('Missing price data.');
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_PRICE_BYTES) {
      void reader.cancel();
      throw new Error('Price data exceeds response limit.');
    }
    body += decoder.decode(value, { stream: true });
  }
  // Preserve CoinGecko's decimal precision before comparing with user-entered targets.
  return alertObject(JSON.parse(body + decoder.decode(), (key, value: unknown, context?: { source?: string }) =>
    (key === 'usd' || key === 'usd_24h_change') && typeof value === 'number' ? context?.source ?? null : value));
}

export function freshAlertQuote(quote: AlertQuote | null, now = Date.now()): quote is AlertQuote {
  return quote !== null && quote.observedAtMs <= now && now - quote.observedAtMs <= MAX_SAMPLE_AGE_MS;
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

export async function loadAlertPrices(env: WorkerEnv, keys: readonly string[]): Promise<Map<string, AlertQuote>> {
  if (keys.length === 0) return new Map();
  const config = resolveCoinGeckoConfig(env);
  const coins = keys.filter((key) => COIN_IDS.has(key));
  const mints = keys.filter((key) => !COIN_IDS.has(key));
  const [coinResult, mintResult] = await Promise.allSettled([
    coins.length === 0 ? null : priceJson(config, '/api/v3/simple/price', {
      ids: coins.join(','), vs_currencies: 'usd', precision: 'full', include_last_updated_at: 'true', include_24hr_change: 'true',
    }),
    mints.length === 0 ? null : priceJson(config, `/api/v3/onchain/simple/networks/solana/token_price/${mints.join(',')}`, {
      include_24hr_price_change: 'true',
    }),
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
    const attributes = alertObject(alertObject(mintResult.value?.data)?.attributes);
    const prices = alertObject(attributes?.token_prices);
    const times = alertObject(attributes?.last_trade_timestamp);
    const moves = alertObject(attributes?.h24_price_change_percentage);
    for (const key of mints) {
      const quote = sample(prices?.[key], times?.[key], moves?.[key]);
      if (quote !== null) quotes.set(key, quote);
    }
  }
  if (coinResult.status === 'rejected' || mintResult.status === 'rejected') {
    console.warn('[Price alerts]', { event: 'price_source_unavailable', reference: coinResult.status, onchain: mintResult.status });
  }
  return quotes;
}
