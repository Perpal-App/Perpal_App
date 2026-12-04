import {
  amountFromBaseUnits,
  parseAmount,
  type Amount,
} from '@/domain/money/amount';
import { phoenixClient } from './phoenixClient';
import { formatDecimal, parseDecimal } from './phoenixOrderValidation';

const DECIMALS = 10 as const;
const FUNDING_DECIMALS = 12;
const SCALE = 10n ** BigInt(DECIMALS);

export const PHOENIX_BOOK_AGGREGATIONS = [1, 10, 100, 1000, 10000] as const;
export type PhoenixBookAggregation = (typeof PHOENIX_BOOK_AGGREGATIONS)[number];

export type PhoenixOrderBookLevel = {
  readonly price: Amount;
  readonly amount: Amount;
  readonly notional: Amount;
  readonly orderCount: number;
};

export type PhoenixOrderBook = {
  readonly symbol: string;
  readonly bids: readonly PhoenixOrderBookLevel[];
  readonly asks: readonly PhoenixOrderBookLevel[];
  readonly publishedAtMs: number;
  readonly lastOrderId: number | null;
};

export type PhoenixPublicTrade = {
  readonly key: string;
  readonly symbol: string;
  readonly price: Amount;
  readonly amount: Amount;
  readonly side: string;
  readonly cause: string;
  readonly publishedAtMs: number;
  readonly lastOrderId: number | null;
};

export type PhoenixFundingPoint = {
  readonly fundingRate: string;
  readonly fundingRateBaseUnits: bigint;
  readonly publishedAtMs: number;
};

export function totalBookLiquidity(
  levelsToTotal: readonly PhoenixOrderBookLevel[],
): Amount {
  return amountFromBaseUnits(
    levelsToTotal.reduce((total, level) => total + level.notional.baseUnits, 0n),
    DECIMALS,
  );
}

export function orderBookSpreadPercent(book: PhoenixOrderBook): string | null {
  const bid = book.bids[0]?.price.baseUnits;
  const ask = book.asks[0]?.price.baseUnits;
  if (bid === undefined || ask === undefined || ask <= bid) return null;
  const midTwice = ask + bid;
  const tenThousandths = ((ask - bid) * 2_000_000n + midTwice / 2n) / midTwice;
  const digits = tenThousandths.toString().padStart(5, '0');
  return `${digits.slice(0, -4)}.${digits.slice(-4)}%`;
}

export function orderBookImbalancePercent(book: PhoenixOrderBook): string | null {
  const bids = totalBookLiquidity(book.bids).baseUnits;
  const asks = totalBookLiquidity(book.asks).baseUnits;
  const total = bids + asks;
  if (total === 0n) return null;
  const tenths = (bids * 1000n + total / 2n) / total;
  return `${tenths / 10n}.${tenths % 10n}% bids`;
}

export async function fetchPhoenixOrderBook(
  apiOrigin: string,
  symbol: string,
  aggregation: PhoenixBookAggregation,
  signal?: AbortSignal,
): Promise<PhoenixOrderBook> {
  const api = phoenixClient(apiOrigin).api;
  const [book, market] = await Promise.all([
    api.orderbook().getOrderbook(symbol, { includeSplines: true }),
    api.markets().getMarket(symbol),
  ]);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  return decodePhoenixOrderBook({
    symbol: book.symbol, bids: book.bids, asks: book.asks, slot: book.slot,
    publishedAtMs: Date.now(), aggregation,
    tick: BigInt(market.tickSize) * 10n ** BigInt(DECIMALS - 6 + market.baseLotsDecimals),
  });
}

export function decodePhoenixOrderBook(input: {
  readonly symbol: string;
  readonly bids: readonly [number, number][];
  readonly asks: readonly [number, number][];
  readonly slot: number;
  readonly publishedAtMs: number;
  readonly aggregation: PhoenixBookAggregation;
  readonly tick: bigint;
}): PhoenixOrderBook {
  const bucket = input.tick * BigInt(input.aggregation);
  if (bucket <= 0n) throw new Error('Phoenix returned an invalid order book tick.');
  function levels(rows: readonly [number, number][], ask: boolean): readonly PhoenixOrderBookLevel[] {
    const grouped = new Map<bigint, bigint>();
    for (const [p, size] of rows.slice(0, 200)) {
      if (!Number.isFinite(p) || !Number.isFinite(size) || p <= 0 || size <= 0) continue;
      const price = parseAmount(p.toFixed(DECIMALS), DECIMALS).baseUnits;
      const amount = parseAmount(size.toFixed(DECIMALS), DECIMALS).baseUnits;
      const rounded = (price + (ask ? bucket - 1n : 0n)) / bucket * bucket;
      if (rounded > 0n) grouped.set(rounded, (grouped.get(rounded) ?? 0n) + amount);
    }
    return Array.from(grouped.entries()).sort(([a], [b]) => a === b ? 0 : (a < b ? ask : !ask) ? -1 : 1)
      .slice(0, 50).map(([price, amount]) => ({
        price: amountFromBaseUnits(price, DECIMALS),
        amount: amountFromBaseUnits(amount, DECIMALS),
        notional: amountFromBaseUnits(price * amount / SCALE, DECIMALS),
        orderCount: 0,
      }));
  }
  return {
    symbol: input.symbol,
    bids: levels(input.bids, false),
    asks: levels(input.asks, true),
    publishedAtMs: input.publishedAtMs,
    lastOrderId: input.slot,
  };
}

export async function fetchPhoenixRecentTrades(
  apiOrigin: string,
  symbol: string,
  signal?: AbortSignal,
): Promise<readonly PhoenixPublicTrade[]> {
  const response = await phoenixClient(apiOrigin).api.trades().getMarketFills(symbol, { limit: 80 });
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  return response.data.filter((fill) => fill.marketSymbol === symbol).map((fill) =>
    decodePhoenixFill({ ...fill, timestampMs: fill.timestamp }));
}

export function decodePhoenixFill(fill: {
  readonly marketSymbol: string;
  readonly baseQty: string;
  readonly price: string;
  readonly timestampMs: number;
  readonly transactionSignature: string;
  readonly instructionType: string;
}): PhoenixPublicTrade {
  const base = parseDecimal(fill.baseQty.replace(/^-/, ''), DECIMALS);
  return {
    key: `${fill.transactionSignature}:${milliseconds(fill.timestampMs)}:${fill.baseQty}`,
    symbol: fill.marketSymbol,
    price: parseAmount(Number(fill.price).toFixed(DECIMALS), DECIMALS),
    amount: amountFromBaseUnits(base, DECIMALS),
    side: fill.baseQty.startsWith('-') ? 'ask' : 'bid',
    cause: fill.instructionType,
    publishedAtMs: milliseconds(fill.timestampMs),
    lastOrderId: null,
  };
}

export async function fetchPhoenixFundingHistory(
  apiOrigin: string,
  symbol: string,
  limit: number,
  signal?: AbortSignal,
): Promise<readonly PhoenixFundingPoint[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 4000) {
    throw new Error('Phoenix funding history limit is invalid.');
  }
  const history = await phoenixClient(apiOrigin).api.funding().getFundingRateHistory(symbol, { limit });
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  if (history.symbol !== symbol) throw new Error('Phoenix returned a different funding market.');
  return history.rates.map((point) => {
    const percentage = Number(point.fundingRatePercentage);
    if (!Number.isFinite(percentage)) throw new Error('Phoenix returned an invalid funding rate.');
    const rate = parseDecimal((Math.abs(percentage) / 100).toFixed(FUNDING_DECIMALS), FUNDING_DECIMALS) *
      (percentage < 0 ? -1n : 1n);
    return {
      fundingRate: formatDecimal(rate, FUNDING_DECIMALS),
      fundingRateBaseUnits: rate,
      publishedAtMs: milliseconds(point.timestamp),
    };
  }).sort((a, b) => a.publishedAtMs - b.publishedAtMs);
}

function milliseconds(time: number): number {
  if (!Number.isSafeInteger(time) || time <= 0) throw new Error('Phoenix returned an invalid timestamp.');
  return time < 10_000_000_000 ? time * 1_000 : time;
}
