import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  decodePhoenixOrderBook,
  fetchPhoenixOrderBook,
  type PhoenixBookAggregation,
  type PhoenixOrderBook,
} from '@/integrations/perps/phoenix/phoenixPublicMarket';

export type PhoenixPublicMarketStatus = 'loading' | 'live' | 'reconnecting' | 'error';

export type PhoenixPublicMarketState = {
  readonly book: PhoenixOrderBook | null;
  readonly status: PhoenixPublicMarketStatus;
};

const EMPTY: PhoenixPublicMarketState = { book: null, status: 'loading' };
const FALLBACK_MS = 12_000;

export function usePhoenixPublicMarket(
  apiOrigin: string,
  wsOrigin: string,
  symbol: string,
  aggregation: PhoenixBookAggregation,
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
    let latestSlot = 0;
    let attempts = 0;
    setState(EMPTY);

    const bookUpdate = (book: PhoenixOrderBook) => {
      if (book.symbol !== symbol || signal.aborted) return;
      const slot = book.lastOrderId ?? 0;
      if (slot < latestSlot) return;
      latestSlot = slot;
      setState({ book, status: 'live' });
    };

    const refresh = async () => {
      try {
        bookUpdate(await fetchPhoenixOrderBook(apiOrigin, symbol, aggregation, signal));
        attempts = 0;
      } catch {
        if (signal.aborted) return;
        attempts += 1;
        setState((current) => ({
          ...current,
          status: current.book === null ? 'error' : 'reconnecting',
        }));
      }
      if (signal.aborted) return;
      timer = setTimeout(() => void refresh(), Math.min(45_000, FALLBACK_MS * 2 ** attempts));
    };

    const streams = client.streams;
    if (streams) {
      void (async () => {
        const market = await client.api.markets().getMarket(symbol);
        const priceTick = BigInt(market.tickSize) * 10n ** BigInt(4 + market.baseLotsDecimals);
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
    void refresh();

    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [aggregation, apiOrigin, symbol, wsOrigin]));

  return state;
}
