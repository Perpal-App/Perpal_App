import {
  amountFromBaseUnits,
  parseAmount,
  type Amount,
} from '@/domain/money/amount';
import { phoenixClient } from './phoenixClient';

const DECIMALS = 10 as const;
const SCALE = 10n ** BigInt(DECIMALS);
const EXECUTION_BOOK_MAX_AGE_MS = 5_000;
const executionBooks = new Map<string, PhoenixOrderBook>();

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
  readonly slotIndex?: number;
};

export function rememberPhoenixOrderBook(origin: string, book: PhoenixOrderBook): void {
  const key = `${origin}\u0000${book.symbol}`;
  const previous = executionBooks.get(key);
  if (previous !== undefined && ((book.lastOrderId ?? 0) < (previous.lastOrderId ?? 0) ||
      (book.lastOrderId === previous.lastOrderId && ((book.slotIndex ?? -1) < (previous.slotIndex ?? -1) ||
        (book.slotIndex === previous.slotIndex && book.publishedAtMs < previous.publishedAtMs))))) return;
  executionBooks.delete(key);
  executionBooks.set(key, book);
  const oldest = executionBooks.keys().next().value;
  if (executionBooks.size > 24 && oldest !== undefined) executionBooks.delete(oldest);
}

export function readPhoenixExecutionBook(origin: string, symbol: string): PhoenixOrderBook | null {
  const book = executionBooks.get(`${origin}\u0000${symbol}`);
  if (book === undefined) return null;
  const age = Date.now() - book.publishedAtMs;
  return age >= -EXECUTION_BOOK_MAX_AGE_MS && age < EXECUTION_BOOK_MAX_AGE_MS ? book : null;
}

export async function fetchPhoenixExecutionBook(origin: string, symbol: string, signal?: AbortSignal): Promise<PhoenixOrderBook> {
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const cached = readPhoenixExecutionBook(origin, symbol);
  if (cached !== null) return cached;
  const book = await fetchPhoenixOrderBook(origin, symbol, signal);
  if (book.symbol !== symbol) throw new Error('Phoenix returned a different market order book.');
  rememberPhoenixOrderBook(origin, book);
  const current = readPhoenixExecutionBook(origin, symbol);
  if (current === null) throw new Error('The Phoenix order book is stale.');
  return current;
}

export function phoenixBookLevels(book: PhoenixOrderBook, side: 'bid' | 'ask'): readonly PhoenixOrderBookLevel[] {
  return side === 'bid' ? book.asks : book.bids;
}

export function hasPhoenixOrderDepth(book: PhoenixOrderBook, side: 'bid' | 'ask', amount: bigint, limit: bigint): boolean {
  let remaining = amount;
  for (const level of phoenixBookLevels(book, side)) {
    if (side === 'bid' ? level.price.baseUnits > limit : level.price.baseUnits < limit) break;
    remaining -= level.amount.baseUnits;
    if (remaining <= 0n) return true;
  }
  return false;
}

export function phoenixMarketPriceLimit(price: bigint, slippageBps: bigint, side: 'bid' | 'ask', tick: bigint): bigint {
  const denominator = 10_000n * tick;
  const bound = price * (side === 'bid' ? 10_000n + slippageBps : 10_000n - slippageBps);
  return (bound + (side === 'ask' ? denominator - 1n : 0n)) / denominator * tick;
}

export async function fetchPhoenixOrderBook(
  apiOrigin: string,
  symbol: string,
  signal?: AbortSignal,
): Promise<PhoenixOrderBook> {
  const book = await phoenixClient(apiOrigin).api.orderbook().getOrderbook(symbol, { includeSplines: true });
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  return decodePhoenixOrderBook({
    symbol: book.symbol, bids: book.bids, asks: book.asks, slot: book.slot,
    publishedAtMs: Date.now(),
  });
}

export function decodePhoenixOrderBook(input: {
  readonly symbol: string;
  readonly bids: readonly [number, number][];
  readonly asks: readonly [number, number][];
  readonly slot: number;
  readonly publishedAtMs: number;
  readonly slotIndex?: number;
}): PhoenixOrderBook {
  const parse = (rows: readonly [number, number][], ask: boolean) => {
    const amounts = new Map<bigint, bigint>();
    for (const [p, size] of rows.slice(0, 200)) {
      if (!Number.isFinite(p) || !Number.isFinite(size) || p <= 0 || size <= 0) continue;
      const price = parseAmount(p.toFixed(DECIMALS), DECIMALS).baseUnits;
      const amount = parseAmount(size.toFixed(DECIMALS), DECIMALS).baseUnits;
      if (price > 0n && amount > 0n) amounts.set(price, (amounts.get(price) ?? 0n) + amount);
    }
    return orderBookLevels(amounts, ask);
  };
  return {
    symbol: input.symbol,
    bids: parse(input.bids, false),
    asks: parse(input.asks, true),
    publishedAtMs: input.publishedAtMs,
    lastOrderId: input.slot,
    ...(input.slotIndex === undefined ? {} : { slotIndex: input.slotIndex }),
  };
}

export function aggregatePhoenixOrderBook(
  book: PhoenixOrderBook,
  tickSize: string,
  aggregation: PhoenixBookAggregation,
): PhoenixOrderBook {
  if (aggregation === 1) return book;
  const bucket = parseAmount(tickSize, DECIMALS).baseUnits * BigInt(aggregation);
  if (bucket <= 0n) return book;

  const group = (levels: readonly PhoenixOrderBookLevel[], ask: boolean) => {
    const amounts = new Map<bigint, bigint>();
    for (const { amount, price } of levels) {
      const rounded = (price.baseUnits + (ask ? bucket - 1n : 0n)) / bucket * bucket;
      if (rounded > 0n) amounts.set(rounded, (amounts.get(rounded) ?? 0n) + amount.baseUnits);
    }
    return orderBookLevels(amounts, ask);
  };
  return { ...book, bids: group(book.bids, false), asks: group(book.asks, true) };
}

function orderBookLevels(amounts: ReadonlyMap<bigint, bigint>, ask: boolean): readonly PhoenixOrderBookLevel[] {
  return Array.from(amounts.entries())
    .sort(([a], [b]) => a === b ? 0 : (a < b ? ask : !ask) ? -1 : 1)
    .map(([price, amount]) => ({
      price: amountFromBaseUnits(price, DECIMALS),
      amount: amountFromBaseUnits(amount, DECIMALS),
      notional: amountFromBaseUnits(price * amount / SCALE, DECIMALS),
      orderCount: 0,
    }));
}

