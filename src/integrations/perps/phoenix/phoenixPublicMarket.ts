import {
  amountFromBaseUnits,
  parseAmount,
  type Amount,
} from '@/domain/money/amount';
import { phoenixClient } from './phoenixClient';

const DECIMALS = 10 as const;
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

