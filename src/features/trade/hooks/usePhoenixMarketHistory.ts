import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  fetchPhoenixMarketHistory,
  type MarketCandle,
  type MarketTimeframe,
} from '@/integrations/perps/phoenix/phoenixHistory';

export type MarketHistoryStatus = 'loading' | 'ready' | 'stale' | 'error';
const REFRESH_INTERVAL_MS = 30_000;
/** Bounded: a few markets' worth of ranges, oldest dropped first. */
const CACHE_LIMIT = 36;

/**
 * A series and the request it answers, kept together so the two can never be read apart.
 *
 * `timeframe: null` is the empty series, and no request can match it.
 */
type MarketSeries = {
  readonly candles: readonly MarketCandle[];
  readonly symbol: string;
  readonly timeframe: MarketTimeframe | null;
};
const NO_SERIES: MarketSeries = { candles: [], symbol: '', timeframe: null };

/**
 * Candles already fetched this session, per market and interval, in memory only.
 *
 * This is what makes switching ranges instant: the chart draws the cached series in the same commit
 * as the tap and the network refresh lands after it, instead of the old line sitting dimmed for the
 * length of a request. Bounded, and never persisted.
 */
const cache = new Map<string, { readonly candles: readonly MarketCandle[]; readonly at: number }>();
const inflight = new Map<string, Promise<readonly MarketCandle[]>>();

function cacheKey(apiOrigin: string, symbol: string, timeframe: MarketTimeframe): string {
  return `${apiOrigin}|${symbol}|${timeframe}`;
}

function remember(key: string, candles: readonly MarketCandle[]): void {
  cache.delete(key);
  cache.set(key, { candles, at: Date.now() });
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Fills the cache for one interval if it is not already there; shares a request already in flight. */
export function prefetchPhoenixMarketHistory(
  apiOrigin: string,
  symbol: string,
  timeframe: MarketTimeframe,
  signal: AbortSignal,
): Promise<void> {
  const key = cacheKey(apiOrigin, symbol, timeframe);
  if (cache.has(key) || apiOrigin.length === 0 || symbol.length === 0) return Promise.resolve();
  let request = inflight.get(key);
  if (request === undefined) {
    request = fetchPhoenixMarketHistory(apiOrigin, symbol, timeframe, signal)
      .then((candles) => {
        if (candles.length > 0) remember(key, candles);
        return candles;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, request);
  }
  return request.then(() => undefined, () => undefined);
}

export function usePhoenixMarketHistory(
  apiOrigin: string,
  symbol: string,
  timeframe: MarketTimeframe,
  enabled = true,
) {
  const [series, setSeries] = useState<MarketSeries>(NO_SERIES);
  const [status, setStatus] = useState<MarketHistoryStatus>('loading');
  const hasData = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!enabled) return undefined;
    const key = cacheKey(apiOrigin, symbol, timeframe);
    const cached = cache.get(key);
    hasData.current = cached !== undefined;
    setSeries(cached === undefined ? NO_SERIES : { candles: cached.candles, symbol, timeframe });
    setStatus(cached === undefined ? 'loading' : 'ready');
    let active = true;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const next = await fetchPhoenixMarketHistory(apiOrigin, symbol, timeframe, controller.signal);
        if (!active) return;
        if (next.length > 0) remember(key, next);
        hasData.current = hasData.current || next.length > 0;
        if (next.length > 0) setSeries({ candles: next, symbol, timeframe });
        setStatus(next.length > 0 ? 'ready' : hasData.current ? 'stale' : 'error');
      } catch {
        if (active && !controller.signal.aborted) setStatus(hasData.current ? 'stale' : 'error');
      } finally {
        if (active) timer = setTimeout(() => void load(), REFRESH_INTERVAL_MS);
      }
    };
    if (apiOrigin.length > 0 && symbol.length > 0) {
      // A fresh cache entry refreshes on the normal cadence; a stale or missing one now.
      const age = cached === undefined ? Infinity : Date.now() - cached.at;
      if (age >= REFRESH_INTERVAL_MS) void load();
      else timer = setTimeout(() => void load(), REFRESH_INTERVAL_MS - age);
    } else setStatus('error');
    return () => {
      active = false;
      controller?.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [apiOrigin, enabled, symbol, timeframe]));
  /**
   * Whether the series on hand is the one that was asked for, worked out during render, so a
   * consumer never sees one interval's candles under another interval's label for a commit.
   * A cached series answers in the same render the interval changes.
   */
  const cached = series.timeframe === timeframe && series.symbol === symbol
    ? null
    : cache.get(cacheKey(apiOrigin, symbol, timeframe)) ?? null;
  const answers = series.timeframe === timeframe && series.symbol === symbol;
  return {
    candles: answers ? series.candles : cached?.candles ?? NO_SERIES.candles,
    // A failure is reported even though no series answers the request — that is exactly when there is
    // nothing to report but the failure. Otherwise a request without its series is still in flight.
    status: answers ? status : cached !== null ? 'ready' : status === 'error' ? 'error' : 'loading',
  };
}
