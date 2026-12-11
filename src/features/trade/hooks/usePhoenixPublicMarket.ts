import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import { isPhoenixPriceTimestampCurrent, PHOENIX_PRICE_MAX_AGE_MS } from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  decodePhoenixOrderBook,
  fetchPhoenixOrderBook,
  rememberPhoenixOrderBook,
  type PhoenixOrderBook,
} from '@/integrations/perps/phoenix/phoenixPublicMarket';

export type PhoenixPublicMarketStatus = 'loading' | 'live' | 'reconnecting' | 'error';

export type PhoenixPublicMarketState = {
  readonly book: PhoenixOrderBook | null;
  readonly status: PhoenixPublicMarketStatus;
};

const EMPTY: PhoenixPublicMarketState = { book: null, status: 'loading' };
const FALLBACK_MS = 12_000;
/**
 * The fastest the order book re-renders, whatever the stream's rate. Each render redraws every rolling
 * figure and restarts the depth glide, so a consumer picks the slowest rate that still reads as live:
 * the order book screen 2 a second, the market screen's summary once a second.
 */
const STREAM_FLUSH_MS = 500;

export function usePhoenixPublicMarket(
  apiOrigin: string,
  wsOrigin: string,
  symbol: string,
  flushMs: number = STREAM_FLUSH_MS,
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
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let pending: Parameters<typeof decodePhoenixOrderBook>[0] | undefined;
    let latest: PhoenixOrderBook | null = null;
    let refreshing = false;
    let attempts = 0;
    const isForeground = () => AppState.currentState !== 'background';
    setState(EMPTY);

    const bookUpdate = (book: PhoenixOrderBook) => {
      if (book.symbol !== symbol || signal.aborted ||
          !isPhoenixPriceTimestampCurrent(book.publishedAtMs)) return;
      const slot = book.lastOrderId ?? 0;
      const latestSlot = latest?.lastOrderId ?? 0;
      if (slot < latestSlot || (slot === latestSlot && latest !== null && (
        (book.slotIndex ?? -1) < (latest.slotIndex ?? -1) ||
        (book.slotIndex === latest.slotIndex && book.publishedAtMs < latest.publishedAtMs)
      ))) return;
      latest = book;
      rememberPhoenixOrderBook(apiOrigin, book);
      clearTimeout(expiry);
      setState({ book, status: 'live' });
      expiry = setTimeout(() => {
        if (!signal.aborted) setState({ book: null, status: 'reconnecting' });
      }, book.publishedAtMs + PHOENIX_PRICE_MAX_AGE_MS - Date.now());
    };

    const refresh = async () => {
      if (refreshing || signal.aborted || !isForeground()) return;
      refreshing = true;
      try {
        bookUpdate(await fetchPhoenixOrderBook(apiOrigin, symbol, signal));
        attempts = 0;
      } catch {
        if (signal.aborted) return;
        attempts += 1;
        setState((current) => current.book === null ? { book: null, status: 'error' } : current);
      } finally {
        refreshing = false;
        if (!signal.aborted && isForeground()) {
          timer = setTimeout(() => void refresh(), Math.min(45_000, FALLBACK_MS * 2 ** attempts));
        }
      }
    };

    const foreground = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state !== 'active') return;
      if (latest !== null && !isPhoenixPriceTimestampCurrent(latest.publishedAtMs)) {
        setState({ book: null, status: 'reconnecting' });
      }
      void refresh();
    });

    const streams = client.streams;
    if (streams) {
      void (async () => {
        for await (const next of streams.l2Book(symbol, {}, signal)) {
          const update = {
            symbol: next.market, bids: next.bids, asks: next.asks, slot: Number(next.slot),
            publishedAtMs: next.ts,
            ...(next.slotIndex === undefined ? {} : { slotIndex: next.slotIndex }),
          };
          if (pending === undefined || update.slot > pending.slot || (update.slot === pending.slot &&
              (update.slotIndex ?? -1) >= (pending.slotIndex ?? -1))) pending = update;
          flush ??= setTimeout(() => {
            flush = undefined;
            const current = pending;
            pending = undefined;
            if (current === undefined || signal.aborted) return;
            try {
              bookUpdate(decodePhoenixOrderBook(current));
            } catch {
              // The REST snapshot can recover an invalid stream update.
            }
          }, flushMs);
        }
      })().catch(() => {
        if (!signal.aborted && latest === null) setState({ book: null, status: 'reconnecting' });
      });
    }
    void refresh();

    return () => {
      abort.abort();
      foreground.remove();
      clearTimeout(timer);
      clearTimeout(expiry);
      clearTimeout(flush);
    };
  }, [apiOrigin, flushMs, symbol, wsOrigin]));

  return state;
}
