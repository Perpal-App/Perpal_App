import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  decodePhoenixFill,
  decodePhoenixOrderBook,
  fetchPhoenixOrderBook,
  fetchPhoenixRecentTrades,
  type PhoenixBookAggregation,
  type PhoenixOrderBook,
  type PhoenixPublicTrade,
} from '@/integrations/perps/phoenix/phoenixPublicMarket';

export type PhoenixPublicMarketStatus = 'loading' | 'live' | 'reconnecting' | 'error';

export type PhoenixPublicMarketState = {
  readonly book: PhoenixOrderBook | null;
  readonly trades: readonly PhoenixPublicTrade[];
  readonly status: PhoenixPublicMarketStatus;
};

const EMPTY: PhoenixPublicMarketState = { book: null, trades: [], status: 'loading' };
const FALLBACK_MS = 12_000;

export function usePhoenixPublicMarket(
  apiOrigin: string,
  wsOrigin: string,
  symbol: string,
  aggregation: PhoenixBookAggregation,
  includeBook = true,
): PhoenixPublicMarketState {
  const [state, setState] = useState<PhoenixPublicMarketState>(EMPTY);

  useFocusEffect(useCallback(() => {
    if (!apiOrigin || !wsOrigin || !symbol) {
      setState({ ...EMPTY, status: 'error' });
      return undefined;
    }
    const client = phoenixClient(apiOrigin);
    const abort = new AbortController();
    const { signal } = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let priceTick: bigint | null = null;
    let latestSlot = 0;
    let attempts = 0;
    setState(EMPTY);

    const bookUpdate = (book: PhoenixOrderBook | null) => {
      if (book === null || book.symbol !== symbol || signal.aborted) return;
      const slot = book.lastOrderId ?? 0;
      if (slot < latestSlot) return;
      latestSlot = slot;
      setState((current) => ({ ...current, book, status: 'live' }));
    };
    const tradeUpdate = (trades: readonly PhoenixPublicTrade[]) => {
      if (signal.aborted) return;
      setState((current) => {
        const byId = new Map([...current.trades, ...trades].map((trade) => [trade.key, trade]));
        return {
          ...current,
          status: includeBook && current.book === null ? current.status : 'live',
          trades: Array.from(byId.values()).sort((a, b) => b.publishedAtMs - a.publishedAtMs).slice(0, 80),
        };
      });
    };

    const refresh = async () => {
      const [book, trades] = await Promise.allSettled([
        includeBook ? fetchPhoenixOrderBook(apiOrigin, symbol, aggregation, signal) : Promise.resolve(null),
        fetchPhoenixRecentTrades(apiOrigin, symbol, signal),
      ]);
      if (signal.aborted) return;
      if (book.status === 'fulfilled') bookUpdate(book.value);
      if (trades.status === 'fulfilled') tradeUpdate(trades.value);
      const healthy = includeBook ? book.status === 'fulfilled' : trades.status === 'fulfilled';
      attempts = healthy ? 0 : attempts + 1;
      if (!healthy) setState((current) => ({
        ...current,
        status: current.book === null && current.trades.length === 0 ? 'error' : 'reconnecting',
      }));
      timer = setTimeout(() => void refresh(), Math.min(45_000, FALLBACK_MS * 2 ** attempts));
    };

    const streams = client.streams;
    if (streams && includeBook) {
      void (async () => {
        const market = await client.api.markets().getMarket(symbol);
        priceTick = BigInt(market.tickSize) * 10n ** BigInt(4 + market.baseLotsDecimals);
        if (signal.aborted) return;
        for await (const next of streams.l2Book(symbol, {}, signal)) {
          bookUpdate(decodePhoenixOrderBook({
            symbol: next.market, bids: next.bids, asks: next.asks, slot: Number(next.slot),
            publishedAtMs: next.ts, aggregation, tick: priceTick,
          }));
        }
      })().catch(() => {
        if (!signal.aborted) setState((current) => ({ ...current, status: 'reconnecting' }));
      });
    }
    if (streams) {
      void (async () => {
        for await (const { fill } of streams.fills(symbol, signal)) tradeUpdate([decodePhoenixFill(fill)]);
      })().catch(() => {
        // The bounded REST refresh continues when the stream is interrupted.
      });
    }
    void refresh();

    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [aggregation, apiOrigin, includeBook, symbol, wsOrigin]));

  return state;
}
