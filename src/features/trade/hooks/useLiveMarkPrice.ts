import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  isPhoenixPriceTimestampCurrent,
  PHOENIX_PRICE_MAX_AGE_MS,
} from '@/integrations/perps/phoenix/phoenixMarketData';

/** A sampled mark: one per bucket, so a busy stream never grows the line past a few hundred points. */
export type LiveTick = { readonly t: number; readonly v: number };

export type LiveMark = {
  /** The latest streamed mark, or null while the feed has no current mark. */
  readonly price: number | null;
  readonly publishedAtMs: number;
  /** The marks of the last `WINDOW_MS`, one per `BUCKET_MS`, oldest first. */
  readonly ticks: readonly LiveTick[];
};

const WINDOW_MS = 30 * 60_000;
const BUCKET_MS = 10_000;
/** At most one render a second, however fast the stream runs. */
const FLUSH_MS = 1_000;
const EMPTY: LiveMark = { price: null, publishedAtMs: 0, ticks: [] };

/**
 * The market's mark price as it moves, from Phoenix's `marketStats` stream.
 *
 * Messages are published at most once a second. Each 10 s bucket keeps its last mark and only the
 * last 30 minutes are kept. A stalled stream expires at the same age as the REST snapshot.
 */
export function useLiveMarkPrice(apiOrigin: string, symbol: string): LiveMark {
  const [state, setState] = useState<LiveMark>(EMPTY);

  useFocusEffect(useCallback(() => {
    if (apiOrigin.length === 0 || symbol.length === 0) return undefined;
    const streams = phoenixClient(apiOrigin).streams;
    if (!streams) return undefined;
    const abort = new AbortController();
    let flush: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let pending = EMPTY;
    setState(EMPTY);

    const publish = () => {
      flush = undefined;
      if (abort.signal.aborted) return;
      clearTimeout(expiry);
      const remaining = pending.publishedAtMs + PHOENIX_PRICE_MAX_AGE_MS - Date.now();
      setState(remaining > 0 ? pending : { ...pending, price: null });
      if (remaining > 0) {
        expiry = setTimeout(() => setState((last) => ({ ...last, price: null })), remaining);
      }
    };
    const take = (price: number, at: number) => {
      const bucket = Math.floor(at / BUCKET_MS) * BUCKET_MS;
      const kept = pending.ticks.filter((tick) => tick.t >= at - WINDOW_MS && tick.t !== bucket);
      pending = { price, publishedAtMs: at, ticks: [...kept, { t: bucket, v: price }] };
      flush ??= setTimeout(publish, FLUSH_MS);
    };

    void (async () => {
      for await (const update of streams.marketStats(symbol, abort.signal)) {
        const { markPrice, timestamp } = update.stats;
        if (update.symbol !== symbol || !Number.isFinite(markPrice) || markPrice <= 0) continue;
        // Rise normalizes the wire timestamp to milliseconds.
        const at = Number(timestamp);
        if (at < pending.publishedAtMs || !isPhoenixPriceTimestampCurrent(at)) continue;
        take(markPrice, at);
      }
    })().catch(() => {
      // The polled snapshot keeps the price current when the stream is interrupted.
    });

    return () => {
      abort.abort();
      clearTimeout(flush);
      clearTimeout(expiry);
    };
  }, [apiOrigin, symbol]));

  return state;
}
