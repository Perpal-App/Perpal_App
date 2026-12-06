import type { MarketStats } from '@ellipsis-labs/rise';
import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useState } from 'react';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  isPhoenixPriceTimestampCurrent,
  PHOENIX_PRICE_MAX_AGE_MS,
  toPhoenixSnapshot,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';

/** A sampled mark: one per bucket, so a busy stream never grows the line past a few hundred points. */
export type LiveTick = { readonly t: number; readonly v: number };

type LiveMark = {
  readonly snapshot: PhoenixMarketSnapshot | null;
  /** The marks of the last `WINDOW_MS`, one per `BUCKET_MS`, oldest first. */
  readonly ticks: readonly LiveTick[];
};

const WINDOW_MS = 30 * 60_000;
const BUCKET_MS = 10_000;
/** At most one render a second, however fast the stream runs. */
const FLUSH_MS = 1_000;
const EMPTY: LiveMark = { snapshot: null, ticks: [] };

/** One mark for the market screen, its chart, and the open order ticket. */
export const MarketMarkContext = createContext<LiveMark>(EMPTY);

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
    let latest: MarketStats | null = null;
    let ticks: readonly LiveTick[] = [];
    setState(EMPTY);

    const publish = () => {
      flush = undefined;
      if (abort.signal.aborted || latest === null) return;
      let snapshot: PhoenixMarketSnapshot;
      try {
        snapshot = toPhoenixSnapshot(symbol, latest);
      } catch {
        return;
      }
      clearTimeout(expiry);
      const remaining = snapshot.pricePublishedAtMs + PHOENIX_PRICE_MAX_AGE_MS - Date.now();
      setState({ snapshot: remaining > 0 ? snapshot : null, ticks });
      if (remaining > 0) {
        expiry = setTimeout(() => setState((last) => ({ ...last, snapshot: null })), remaining);
      }
    };

    void (async () => {
      for await (const update of streams.marketStats(symbol, abort.signal)) {
        const { markPrice, timestamp } = update.stats;
        if (update.symbol !== symbol || !Number.isFinite(markPrice) || markPrice <= 0) continue;
        // Rise normalizes the wire timestamp to milliseconds.
        const at = Number(timestamp);
        if ((latest !== null && timestamp < latest.timestamp) || !isPhoenixPriceTimestampCurrent(at)) continue;
        latest = update.stats;
        const bucket = Math.floor(at / BUCKET_MS) * BUCKET_MS;
        ticks = [...ticks.filter((tick) => tick.t >= at - WINDOW_MS && tick.t !== bucket), { t: bucket, v: markPrice }];
        flush ??= setTimeout(publish, FLUSH_MS);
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
