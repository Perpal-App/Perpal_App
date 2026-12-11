import {
  ExchangeMarketConfigSchema, get, LatestMarketsStatsResponseSchema,
  type ExchangeMarketConfig, type LatestMarketStatsResponse, type MarketStats,
} from '@ellipsis-labs/rise';

import { amountFromBaseUnits, parseAmount, type Amount } from '@/domain/money/amount';
import { phoenixClient, phoenixMarketDataApi } from '@/integrations/perps/phoenix/phoenixClient';
import { formatDecimal } from '@/integrations/perps/phoenix/phoenixOrderValidation';

const PRICE_DECIMALS = 10;
export const PHOENIX_PRICE_MAX_AGE_MS = 30_000;
const CATALOG_MAX_AGE_MS = 60_000;

export type PhoenixFundingSchedule = {
  readonly intervalMs: number;
  readonly startedAtMs: number;
};

export type PhoenixMarket = {
  readonly symbol: `${string}-PERP`;
  readonly baseAsset: string;
  readonly displayName: string;
  readonly searchTerms?: readonly string[];
  readonly maxLeverage: number;
  readonly venueRef: string;
  readonly iconUrl: string;
  readonly tickSize: string;
  readonly lotSize: string;
  readonly minOrderSize: string;
  readonly maxOrderSize: string;
  readonly isolatedOnly: boolean;
  readonly tradingAvailable: boolean;
  readonly fundingSchedule?: PhoenixFundingSchedule;
};

export type PhoenixMarketSnapshot = {
  readonly venueRef: string;
  readonly price: Amount;
  readonly oraclePrice: Amount;
  readonly priceStale: boolean;
  readonly pricePublishedAtMs: number;
  readonly change24hBps: number;
  readonly volume24h: Amount;
  readonly openInterest: Amount;
  readonly fundingRate: string;
  readonly nextFundingRate: string | null;
};

type Catalog = {
  readonly configs: ReadonlyMap<string, ExchangeMarketConfig>;
  readonly markets: readonly PhoenixMarket[];
};

let catalog: { origin: string; receivedAt: number; readId: number; data: Catalog } | undefined;
let catalogReadId = 0;
let catalogRequest: { origin: string; promise: Promise<Catalog> } | undefined;
const marketConfigReads = new Map<string, {
  readonly request: Promise<ExchangeMarketConfig>;
  expiresAt: number;
}>();
let marketStatsRead: {
  readonly origin: string;
  readonly request: Promise<readonly PhoenixMarketSnapshot[]>;
  expiresAt: number;
} | undefined;

export function fetchPhoenixMarketCatalog(origin: string, signal?: AbortSignal): Promise<Catalog> {
  if (catalog?.origin === origin && Date.now() - catalog.receivedAt < CATALOG_MAX_AGE_MS) {
    return Promise.resolve(catalog.data);
  }
  // The screen owns its deadline and cancellation. A slower screen read cannot hold up a trade.
  if (signal === undefined && catalogRequest?.origin === origin) return catalogRequest.promise;
  const readId = ++catalogReadId;
  const read = signal === undefined
    ? phoenixClient(origin).api.markets().getMarkets()
    : get(phoenixMarketDataApi(origin), '/v1/view/exchange/markets', ExchangeMarketConfigSchema.array(), { signal });
  const promise = read.then((rows) => {
    const configs = new Map<string, ExchangeMarketConfig>();
    const markets: PhoenixMarket[] = [];
    for (const row of rows) {
      const market = toPhoenixMarket(row);
      if (market === null || configs.has(row.symbol)) continue;
      configs.set(row.symbol, row);
      markets.push(market);
    }
    const data = { configs, markets };
    if (!signal?.aborted && (catalog === undefined || readId > catalog.readId)) {
      catalog = { origin, receivedAt: Date.now(), readId, data };
    }
    return data;
  }).finally(() => {
    if (catalogRequest?.promise === promise) catalogRequest = undefined;
  });
  if (signal === undefined) catalogRequest = { origin, promise };
  return promise;
}

export async function fetchPhoenixMarket(origin: string, symbol: string, signal?: AbortSignal) {
  const row = await fetchPhoenixMarketConfig(origin, symbol);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const market = toPhoenixMarket(row);
  if (market === null || row.symbol !== symbol) throw new Error('Phoenix market parameters are unavailable.');
  return market;
}

export function fetchPhoenixMarketConfig(origin: string, symbol: string): Promise<ExchangeMarketConfig> {
  const now = Date.now();
  const key = `${origin}:\u0000${symbol}`;
  const cached = marketConfigReads.get(key);
  if (cached !== undefined && now < cached.expiresAt) return cached.request;
  for (const [id, entry] of marketConfigReads) {
    if (now >= entry.expiresAt) marketConfigReads.delete(id);
  }
  const request = phoenixClient(origin).api.markets().getMarket(symbol);
  const entry = { request, expiresAt: Number.POSITIVE_INFINITY };
  marketConfigReads.set(key, entry);
  void request.then(() => {
    entry.expiresAt = Date.now() + 3_000;
  }, () => {
    marketConfigReads.delete(key);
  });
  return request;
}

export function phoenixMarketAcceptsOrders(market: ExchangeMarketConfig): boolean {
  const sessionStatus = market.commodityMetadata?.status ?? market.commodityStatus;
  return market.marketStatus.toLowerCase() === 'active' &&
    (sessionStatus === undefined || sessionStatus.toLowerCase() === 'active');
}

export function phoenixFormatLots(lots: bigint, baseLotsDecimals: number): string {
  return formatDecimal(lots * 10n ** BigInt(Math.max(-baseLotsDecimals, 0)), Math.max(baseLotsDecimals, 0));
}

export function phoenixFormatTicks(ticks: bigint, market: ExchangeMarketConfig): string {
  const decimals = 6 - market.baseLotsDecimals;
  const amount = ticks * BigInt(market.tickSize) * 10n ** BigInt(Math.max(-decimals, 0));
  return formatDecimal(amount, Math.max(decimals, 0));
}

function toPhoenixMarket(market: ExchangeMarketConfig): PhoenixMarket | null {
  const tier = market.leverageTiers[0];
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(market.symbol) ||
    !Number.isInteger(market.baseLotsDecimals) || market.baseLotsDecimals < 6 - PRICE_DECIMALS ||
    market.baseLotsDecimals > PRICE_DECIMALS ||
    !Number.isSafeInteger(market.tickSize) || market.tickSize <= 0 ||
    tier === undefined || !Number.isSafeInteger(tier.maxSizeBaseLots) || tier.maxSizeBaseLots < 1 ||
    !Number.isInteger(tier.maxLeverage) || tier.maxLeverage < 1
  ) return null;

  const lotsDecimals = market.baseLotsDecimals;
  const lotSize = phoenixFormatLots(1n, lotsDecimals);
  const icon = market.metadata?.logoUri;
  const fundingStart = market.statsSnapshot?.fundingStartIntervalTimestamp;
  const startedAtMs = fundingStart !== undefined && /^\d+$/u.test(fundingStart)
    ? Number(fundingStart) * 1_000 : 0;
  const intervalMs = market.fundingIntervalSeconds * 1_000;
  const fundingSchedule = Number.isSafeInteger(startedAtMs) && startedAtMs > 0 &&
    Number.isSafeInteger(intervalMs) && intervalMs > 0
    ? { intervalMs, startedAtMs } : undefined;
  return {
    symbol: `${market.symbol}-PERP`,
    baseAsset: market.symbol,
    displayName: market.metadata?.name ?? market.displayName ?? market.symbol,
    searchTerms: [
      market.metadata?.assetClass, market.metadata?.coinGeckoId,
      ...(market.metadata?.searchAliases?.slice(0, 12) ?? []),
      ...(market.metadata?.classifications?.slice(0, 12) ?? []),
    ].filter((term): term is string => typeof term === 'string' && term.length > 0 && term.length <= 80),
    maxLeverage: tier.maxLeverage,
    venueRef: market.symbol,
    iconUrl: icon?.startsWith('https:') ? icon : '',
    tickSize: phoenixFormatTicks(1n, market),
    lotSize,
    minOrderSize: lotSize,
    maxOrderSize: phoenixFormatLots(BigInt(tier.maxSizeBaseLots), lotsDecimals),
    isolatedOnly: market.isolatedOnly,
    tradingAvailable: phoenixMarketAcceptsOrders(market),
    ...(fundingSchedule === undefined ? {} : { fundingSchedule }),
  };
}

export function fetchPhoenixMarketSnapshots(apiOrigin: string, signal?: AbortSignal): Promise<readonly PhoenixMarketSnapshot[]> {
  if (signal !== undefined) {
    return get(phoenixMarketDataApi(apiOrigin), '/v1/markets/stats/latest', LatestMarketsStatsResponseSchema, { signal })
      .then(({ markets }) => parseRestMarketSnapshots(markets));
  }
  if (marketStatsRead?.origin === apiOrigin && Date.now() < marketStatsRead.expiresAt) return marketStatsRead.request;
  const request = phoenixClient(apiOrigin).api.markets().getLatestMarketsStats()
    .then(({ markets }) => parseRestMarketSnapshots(markets));
  const entry = { origin: apiOrigin, request, expiresAt: Number.POSITIVE_INFINITY };
  marketStatsRead = entry;
  void request.then(() => {
    entry.expiresAt = Date.now() + 2_000;
  }, () => {
    if (marketStatsRead === entry) marketStatsRead = undefined;
  });
  return request;
}

function parseRestMarketSnapshots(markets: readonly LatestMarketStatsResponse[]): readonly PhoenixMarketSnapshot[] {
  return markets.flatMap((stats) => {
    try {
      return [fromRestMarketStats(stats)];
    } catch {
      return [];
    }
  });
}

export async function fetchPhoenixPrice(
  apiOrigin: string,
  symbol: string,
  signal?: AbortSignal,
): Promise<PhoenixMarketSnapshot> {
  const stats = await phoenixClient(apiOrigin).api.markets().getLatestMarketStats(symbol);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  if (stats.symbol !== symbol) throw new Error('Phoenix returned a different market snapshot.');
  return fromRestMarketStats(stats);
}

export function isPhoenixPriceCurrent(snapshot: PhoenixMarketSnapshot, now = Date.now()): boolean {
  return !snapshot.priceStale && isPhoenixPriceTimestampCurrent(snapshot.pricePublishedAtMs, now);
}

export function isPhoenixPriceTimestampCurrent(published: number, now = Date.now()): boolean {
  return Number.isSafeInteger(published) && published > 0 && published <= now + 5_000 &&
    now - published < PHOENIX_PRICE_MAX_AGE_MS;
}

export function selectCurrentPhoenixSnapshot(
  symbol: string,
  streamed: PhoenixMarketSnapshot | null,
  polled: PhoenixMarketSnapshot | null,
  now = Date.now(),
): PhoenixMarketSnapshot | null {
  const fallback = polled?.venueRef === symbol && isPhoenixPriceCurrent(polled, now) ? polled : null;
  if (streamed?.venueRef !== symbol || !isPhoenixPriceCurrent(streamed, now)) return fallback;
  return fallback === null || streamed.pricePublishedAtMs >= fallback.pricePublishedAtMs ? streamed : fallback;
}

function fromRestMarketStats(stats: LatestMarketStatsResponse): PhoenixMarketSnapshot {
  return toPhoenixSnapshot(stats.symbol, {
    timestamp: stats.timestamp_ms,
    markPrice: stats.mark_price,
    oraclePrice: stats.oracle_price,
    prevDayMarkPrice: stats.prev_day_mark_price,
    currentFundingRate: stats.current_funding_rate,
    dayVolumeUsd: stats.day_volume_usd,
    openInterest: stats.open_interest,
  });
}

export function toPhoenixSnapshot(
  symbol: string,
  stats: Pick<MarketStats, 'timestamp' | 'markPrice' | 'oraclePrice' | 'prevDayMarkPrice' |
    'currentFundingRate' | 'dayVolumeUsd' | 'openInterest'>,
): PhoenixMarketSnapshot {
  const now = Date.now();
  const published = Number(stats.timestamp);
  const price = usd(stats.markPrice);
  const oraclePrice = usd(stats.oraclePrice);
  const lastDay = usd(stats.prevDayMarkPrice).baseUnits;
  if (price.baseUnits <= 0n || oraclePrice.baseUnits <= 0n ||
      !Number.isSafeInteger(published) || published <= 0 || published > now + 5_000) {
    throw new Error('Phoenix returned an invalid market snapshot.');
  }
  // Phoenix publishes these rates in percentage points. The UI formats decimal fractions.
  const currentFundingRate = (stats.currentFundingRate / 100).toFixed(12);
  return {
    venueRef: symbol,
    price,
    oraclePrice,
    priceStale: !isPhoenixPriceTimestampCurrent(published, now),
    pricePublishedAtMs: published,
    change24hBps: lastDay <= 0n ? 0 : Number((price.baseUnits - lastDay) * 10_000n / lastDay),
    volume24h: usd(stats.dayVolumeUsd),
    openInterest: amountFromBaseUnits(
      usd(stats.openInterest).baseUnits * price.baseUnits / 10n ** BigInt(PRICE_DECIMALS),
      PRICE_DECIMALS,
    ),
    fundingRate: currentFundingRate,
    nextFundingRate: null,
  };
}

export function formatPhoenixRatePercent(value: string | null): string {
  if (value === null) return '—';
  const negative = value.startsWith('-');
  const unsigned = negative ? value.slice(1) : value;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const divisor = 10n ** BigInt(fraction.length);
  const magnitude = BigInt(`${whole}${fraction}`);
  const tenThousandths = (magnitude * 1_000_000n + divisor / 2n) / divisor;
  const digits = tenThousandths.toString().padStart(5, '0');
  const sign = tenThousandths === 0n ? '' : negative ? '-' : '+';
  return `${sign}${digits.slice(0, -4)}.${digits.slice(-4)}%`;
}

export function usd(value: number): Amount {
  if (!Number.isFinite(value) || Math.abs(value) >= Number.MAX_SAFE_INTEGER) {
    throw new Error('Phoenix returned an invalid price or volume.');
  }
  return parseAmount(value.toFixed(PRICE_DECIMALS), PRICE_DECIMALS);
}
