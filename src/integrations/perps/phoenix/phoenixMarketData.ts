import { amountFromBaseUnits, parseAmount, type Amount } from '@/domain/money/amount';
import { PHOENIX_LAUNCH_MARKET, phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import { formatDecimal } from '@/integrations/perps/phoenix/phoenixOrderValidation';

const PRICE_DECIMALS = 10;
const STALE_AFTER_MS = 30_000;

export type PhoenixMarket = {
  readonly symbol: `${string}-PERP`;
  readonly baseAsset: string;
  readonly displayName: string;
  readonly maxLeverage: number;
  readonly venueRef: string;
  readonly iconUrl: string;
  readonly tickSize: string;
  readonly lotSize: string;
  readonly minOrderSize: string;
  readonly maxOrderSize: string;
  readonly isolatedOnly: boolean;
  readonly makerFee?: string;
  readonly takerFee?: string;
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

export type PhoenixMarketBundle = {
  readonly markets: readonly PhoenixMarket[];
  readonly snapshots: readonly PhoenixMarketSnapshot[];
};

export async function fetchPhoenixMarketBundle(
  apiOrigin: string,
  _assetOrigin: string,
  signal?: AbortSignal,
): Promise<PhoenixMarketBundle> {
  const api = phoenixClient(apiOrigin).api;
  const [market, snapshot] = await Promise.all([
    api.markets().getMarket(PHOENIX_LAUNCH_MARKET),
    fetchPhoenixPrice(apiOrigin, PHOENIX_LAUNCH_MARKET, signal),
  ]);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const tier = market.leverageTiers[0];
  if (
    market.symbol !== PHOENIX_LAUNCH_MARKET ||
    !Number.isInteger(market.baseLotsDecimals) || market.baseLotsDecimals < 0 ||
    market.baseLotsDecimals > 6 ||
    !Number.isSafeInteger(market.tickSize) || market.tickSize <= 0 ||
    tier === undefined || !Number.isSafeInteger(tier.maxSizeBaseLots) || tier.maxSizeBaseLots < 1 ||
    !Number.isInteger(tier.maxLeverage) || tier.maxLeverage < 1
  ) throw new Error('Phoenix SOL-PERP market parameters are invalid.');

  const lotsDecimals = market.baseLotsDecimals;
  const lotSize = formatDecimal(1n, lotsDecimals);
  const icon = market.metadata?.logoUri;
  return {
    markets: [{
      symbol: 'SOL-PERP',
      baseAsset: 'SOL',
      displayName: market.metadata?.name ?? 'Solana',
      maxLeverage: tier.maxLeverage,
      venueRef: market.symbol,
      iconUrl: icon?.startsWith('https:') ? icon : '',
      tickSize: formatDecimal(BigInt(market.tickSize), 6 - lotsDecimals),
      lotSize,
      minOrderSize: lotSize,
      maxOrderSize: formatDecimal(BigInt(tier.maxSizeBaseLots), lotsDecimals),
      isolatedOnly: market.isolatedOnly,
      makerFee: market.makerFee.toFixed(8),
      takerFee: market.takerFee.toFixed(8),
    }],
    snapshots: [snapshot],
  };
}

export async function fetchPhoenixPrice(
  apiOrigin: string,
  symbol: string,
  signal?: AbortSignal,
): Promise<PhoenixMarketSnapshot> {
  const stats = await phoenixClient(apiOrigin).api.markets().getLatestMarketStats(symbol);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const now = Date.now();
  const published = Number(stats.timestamp_ms);
  const price = usd(stats.mark_price);
  const oraclePrice = usd(stats.oracle_price);
  const lastDay = usd(stats.prev_day_mark_price).baseUnits;
  if (stats.symbol !== symbol || price.baseUnits <= 0n || oraclePrice.baseUnits <= 0n ||
      !Number.isSafeInteger(published) || published <= 0) {
    throw new Error('Phoenix returned an invalid market snapshot.');
  }
  // Phoenix publishes these rates in percentage points. The UI formats decimal fractions.
  const currentFundingRate = (stats.current_funding_rate / 100).toFixed(12);
  return {
    venueRef: stats.symbol,
    price,
    oraclePrice,
    priceStale: published > now + 5_000 || now - published > STALE_AFTER_MS,
    pricePublishedAtMs: published,
    change24hBps: lastDay <= 0n ? 0 : Number((price.baseUnits - lastDay) * 10_000n / lastDay),
    volume24h: usd(stats.day_volume_usd),
    openInterest: amountFromBaseUnits(
      usd(stats.open_interest).baseUnits * price.baseUnits / 10n ** BigInt(PRICE_DECIMALS),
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
