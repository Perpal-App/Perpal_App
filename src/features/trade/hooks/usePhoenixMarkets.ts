import { useCallback, useSyncExternalStore } from 'react';
import { useSettledFocusEffect } from '@/navigation/useSettledFocusEffect';
import { AppState } from 'react-native';

import { isPhoenixRateLimited, phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import {
  fetchPhoenixMarketCatalog,
  fetchPhoenixMarketSnapshots,
  isPhoenixPriceCurrent,
  PHOENIX_PRICE_MAX_AGE_MS,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';

export type PhoenixVenueState = 'idle' | 'loading' | 'ready' | 'error';
export type PhoenixVenueSnapshotState = {
  readonly markets: readonly PhoenixMarket[];
  readonly snapshots: readonly PhoenixMarketSnapshot[];
  readonly status: PhoenixVenueState;
};

const REFRESH_MS = 10_000;
const RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const EMPTY: PhoenixVenueSnapshotState = { markets: [], snapshots: [], status: 'idle' };
const listeners = new Set<() => void>();
let state = EMPTY;
let origin = '';
let holders = 0;
let stop: (() => void) | null = null;
let linger: ReturnType<typeof setTimeout> | undefined;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: PhoenixVenueSnapshotState): void {
  // Each poll rebuilds every market and snapshot. Reusing the ones that did not change keeps their
  // identity, so a screen showing one market (its chart, header, and panels) does not redraw every 10 s
  // because the catalog came back the same; and an unchanged poll notifies no one at all.
  const markets = share(state.markets, next.markets, (market) => market.venueRef);
  const snapshots = share(state.snapshots, next.snapshots, (snapshot) => snapshot.venueRef);
  if (markets === state.markets && snapshots === state.snapshots && next.status === state.status) return;
  state = { markets, snapshots, status: next.status };
  listeners.forEach((listener) => listener());
}

/** `next`, with every item equal to the one it replaces swapped for that one; `previous` if all are. */
function share<T>(previous: readonly T[], next: readonly T[], key: (item: T) => string): readonly T[] {
  if (previous === next) return previous;
  const before = new Map(previous.map((item) => [key(item), item]));
  let same = previous.length === next.length;
  const merged = next.map((item, index) => {
    const prior = before.get(key(item));
    const kept = prior !== undefined && (prior === item || equal(prior, item)) ? prior : item;
    if (kept !== previous[index]) same = false;
    return kept;
  });
  return same ? previous : merged;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, bigints) === JSON.stringify(b, bigints);
}

function bigints(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? `${value}n` : value;
}

export function readPhoenixVenueSnapshot(apiOrigin: string): PhoenixVenueSnapshotState {
  return origin === apiOrigin ? state : EMPTY;
}

function retain(apiOrigin: string): () => void {
  if (origin !== apiOrigin) {
    stop?.();
    stop = null;
    origin = apiOrigin;
    publish(EMPTY);
  }
  clearTimeout(linger);
  holders += 1;
  if (stop === null) stop = poll(apiOrigin);

  return () => {
    holders -= 1;
    if (holders !== 0) return;
    linger = setTimeout(() => {
      stop?.();
      stop = null;
    }, 3_000);
  };
}

function poll(apiOrigin: string): () => void {
  const abort = new AbortController();
  let active = AppState.currentState === 'active' || AppState.currentState === null;
  let loading = false;
  let failures = 0;
  let retryNotBefore = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  if (state.status === 'idle') publish({ ...EMPTY, status: 'loading' });

  const expirePrices = () => {
    clearTimeout(expiry);
    if (!active || abort.signal.aborted) return;
    const now = Date.now();
    let nextExpiry = Infinity;
    const snapshots = state.snapshots.map((snapshot) => {
      if (snapshot.priceStale) return snapshot;
      if (!isPhoenixPriceCurrent(snapshot, now)) return { ...snapshot, priceStale: true };
      nextExpiry = Math.min(nextExpiry, snapshot.pricePublishedAtMs + PHOENIX_PRICE_MAX_AGE_MS);
      return snapshot;
    });
    const status = state.status === 'ready' && state.markets.length > 0 && nextExpiry === Infinity
      ? 'error' : state.status;
    if (status !== state.status || snapshots.some((snapshot, index) => snapshot !== state.snapshots[index])) {
      publish({ ...state, snapshots, status });
    }
    if (nextExpiry !== Infinity) expiry = setTimeout(expirePrices, nextExpiry - now);
  };

  const schedule = (delayMs: number) => {
    if (active && !abort.signal.aborted) timer = setTimeout(() => void load(), delayMs);
  };

  const load = async () => {
    if (!active || abort.signal.aborted || loading) return;
    const cooldown = retryNotBefore - Date.now();
    if (cooldown > 0) {
      schedule(cooldown);
      return;
    }
    loading = true;
    let delay = REFRESH_MS;
    try {
      const [catalog, stats] = await Promise.allSettled([
        fetchPhoenixMarketCatalog(apiOrigin),
        fetchPhoenixMarketSnapshots(apiOrigin),
      ]);
      if (!active || abort.signal.aborted) return;
      const markets = catalog.status === 'fulfilled' ? catalog.value.markets : state.markets;
      const next = new Map(stats.status === 'fulfilled' ? stats.value.map((row) => [row.venueRef, row]) : []);
      const previous = new Map(state.snapshots.map((row) => [row.venueRef, row]));
      const now = Date.now();
      const snapshots = markets.flatMap(({ venueRef }) => {
        const current = next.get(venueRef);
        const prior = previous.get(venueRef);
        const snapshot = current !== undefined &&
          (prior === undefined || current.pricePublishedAtMs >= prior.pricePublishedAtMs) ? current : prior;
        if (snapshot === undefined) return [];
        return snapshot.priceStale || isPhoenixPriceCurrent(snapshot, now)
          ? [snapshot] : [{ ...snapshot, priceStale: true }];
      });
      const failed = catalog.status === 'rejected' || stats.status === 'rejected' ||
        (markets.length > 0 && !snapshots.some((snapshot) => !snapshot.priceStale));
      publish({ markets, snapshots, status: failed ? 'error' : 'ready' });
      if (failed) {
        const catalogError: unknown = catalog.status === 'rejected' ? catalog.reason : undefined;
        const statsError: unknown = stats.status === 'rejected' ? stats.reason : undefined;
        delay = retry(isPhoenixRateLimited(statsError) ? statsError : catalogError ?? statsError);
      } else {
        failures = 0;
      }
    } catch (cause) {
      if (!active || abort.signal.aborted) return;
      publish({ ...state, status: 'error' });
      delay = retry(cause);
    } finally {
      loading = false;
      expirePrices();
      schedule(delay);
    }
  };

  const retry = (cause: unknown) => {
    const delay = phoenixRetryDelay(cause, ++failures, RETRY_MS, MAX_RETRY_MS);
    retryNotBefore = isPhoenixRateLimited(cause) ? Date.now() + delay : 0;
    return delay;
  };

  const foreground = AppState.addEventListener('change', (next) => {
    const wasActive = active;
    active = next === 'active';
    if (wasActive === active) return;
    clearTimeout(timer);
    expirePrices();
    if (active) void load();
  });
  expirePrices();
  void load();
  return () => {
    abort.abort();
    foreground.remove();
    clearTimeout(timer);
    clearTimeout(expiry);
  };
}

export function usePhoenixMarkets(
  apiOrigin: string,
  _assetOrigin: string,
  _wsOrigin: string,
  enabled = true,
): PhoenixVenueSnapshotState {
  const getSnapshot = useCallback(() => readPhoenixVenueSnapshot(apiOrigin), [apiOrigin]);
  useSettledFocusEffect(useCallback(
    () => enabled && apiOrigin.length > 0 ? retain(apiOrigin) : undefined,
    [apiOrigin, enabled],
  ));
  return useSyncExternalStore(subscribe, getSnapshot);
}
