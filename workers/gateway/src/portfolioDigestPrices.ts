import { parseAmount } from '../../../src/domain/money/amount';
import { DIGEST_HOUR_MS, DIGEST_USD_DECIMALS } from '../../../src/integrations/solana/portfolioDigestProtocol';
import { resolveCoinGeckoConfig, type WorkerEnv } from './env';
import { fetchDigestJson, NATIVE_SOL_MINT, record, retryDigestProviderRead, type DigestQuantity } from './portfolioDigestSolana';

const PRICE_DECIMALS = 18;
const MAX_MARK_AGE = 3 * DIGEST_HOUR_MS;
const PRICE_CACHE = 'perpal-digest-prices-v1';
const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

type Mark = { readonly atMs: number; readonly price: string };
export type DigestPrices = ReadonlyMap<string, readonly Mark[]>;

export function quoteUnits(value: unknown): bigint {
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER / 1_000_000) {
    return parseAmount(value.toFixed(DIGEST_USD_DECIMALS), DIGEST_USD_DECIMALS).baseUnits;
  }
  if (typeof value !== 'string' || !/^-?\d{1,20}(?:\.\d{1,6})?$/u.test(value)) throw new Error('Invalid USD value.');
  return parseAmount(value, DIGEST_USD_DECIMALS).baseUnits;
}

export function digestValue(prices: DigestPrices, mint: string, quantity: DigestQuantity, atMs: number): bigint | null {
  if (quantity.units === 0n) return 0n;
  const marks = prices.get(mint);
  if (marks === undefined) return null;
  const mark = marks.find((point) => point.atMs <= atMs && atMs - point.atMs <= MAX_MARK_AGE);
  if (mark === undefined) return null;
  const price = parseAmount(mark.price, PRICE_DECIMALS);
  const scale = 10n ** BigInt(quantity.decimals + price.decimals - DIGEST_USD_DECIMALS);
  const signedProduct = quantity.units * price.baseUnits;
  const magnitude = signedProduct < 0n ? -signedProduct : signedProduct;
  const value = (magnitude + scale / 2n) / scale;
  return signedProduct < 0n ? -value : value;
}

export function valueSol(prices: DigestPrices, lamports: bigint, atMs: number): bigint | null {
  return digestValue(prices, NATIVE_SOL_MINT, { units: lamports, decimals: 9 }, atMs);
}

export async function loadDigestPrices(input: {
  readonly env: WorkerEnv;
  readonly mints: readonly string[];
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly signal: AbortSignal;
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<DigestPrices> {
  const config = resolveCoinGeckoConfig(input.env);
  const cache = await caches.open(PRICE_CACHE);
  const results = await Promise.allSettled(input.mints.map(async (mint) => {
    // The token endpoint uses one pool and skips hours without swaps. Price canonical USDC by its coin ID.
    const coinId = mint === NATIVE_SOL_MINT ? 'solana' : mint === SOLANA_USDC_MINT ? 'usd-coin' : null;
    const url = new URL(coinId === null ? `/api/v3/onchain/networks/solana/tokens/${mint}/ohlcv/hour`
      : `/api/v3/coins/${coinId}/market_chart/range`, config.origin);
    if (coinId !== null) {
      url.searchParams.set('vs_currency', 'usd');
      url.searchParams.set('from', String((input.startAtMs - MAX_MARK_AGE) / 1000));
      url.searchParams.set('to', String(input.endAtMs / 1000));
    } else {
      url.searchParams.set('currency', 'usd');
      url.searchParams.set('aggregate', '1');
      url.searchParams.set('limit', '174');
      url.searchParams.set('before_timestamp', String(input.endAtMs / 1000 - 1));
    }
    const key = new Request(url);
    const cached = await cache.match(key);
    if (cached !== undefined) return [mint, await cached.json<Mark[]>()] as const;
    const body = record(await retryDigestProviderRead(() => fetchDigestJson(url, input.signal, { headers: {
      accept: 'application/json',
      ...(config.apiKey === null ? {} : { [config.keyHeader]: config.apiKey }),
    } }), input.signal));
    const raw = coinId === null ? record(record(body.data).attributes).ohlcv_list : body.prices;
    if (!Array.isArray(raw) || raw.length > 400) throw new Error('Invalid price history.');
    const marks = raw.flatMap((item): Mark[] => {
      if (!Array.isArray(item) || !Number.isSafeInteger(item[0])) return [];
      const atMs = coinId === null ? item[0] * 1000 + DIGEST_HOUR_MS : item[0];
      const value = coinId === null ? item[4] : item[1];
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 1e15 ||
          atMs > input.endAtMs || atMs < input.startAtMs - MAX_MARK_AGE) return [];
      const price = value.toFixed(PRICE_DECIMALS);
      return parseAmount(price, PRICE_DECIMALS).baseUnits === 0n ? [] : [{ atMs, price }];
    }).sort((left, right) => right.atMs - left.atMs);
    if (marks.length === 0) throw new Error('Missing market prices.');
    const cacheWrite = cache.put(key, new Response(JSON.stringify(marks), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=900' },
    })).catch(() => undefined);
    if (input.waitUntil === undefined) await cacheWrite;
    else input.waitUntil(cacheWrite);
    return [mint, marks] as const;
  }));
  return new Map(results.flatMap((entry) => entry.status === 'fulfilled' ? [entry.value] : []));
}
