import { useCallback, useSyncExternalStore } from 'react';
import { useSettledFocusEffect } from '@/navigation/useSettledFocusEffect';
import { AppState } from 'react-native';

import {
  fetchPhoenixMarketCatalog,
  fetchPhoenixMarketSnapshots,
  isPhoenixPriceCurrent,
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
  state = next;
  listeners.forEach((listener) => listener());
}

function getSnapshot(): PhoenixVenueSnapshotState {
  return state;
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
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (state.markets.length === 0) publish({ ...EMPTY, status: 'loading' });

  const load = async () => {
    try {
      if (AppState.currentState === 'background') return;
      const [catalog, stats] = await Promise.allSettled([
        fetchPhoenixMarketCatalog(apiOrigin),
        fetchPhoenixMarketSnapshots(apiOrigin),
      ]);
      if (abort.signal.aborted) return;
      const markets = catalog.status === 'fulfilled' ? catalog.value.markets : state.markets;
      const next = new Map(stats.status === 'fulfilled' ? stats.value.map((row) => [row.venueRef, row]) : []);
      const previous = new Map(state.snapshots.map((row) => [row.venueRef, row]));
      const snapshots = markets.flatMap(({ venueRef }) => {
        const current = next.get(venueRef);
        const prior = previous.get(venueRef);
        if (current !== undefined && (prior === undefined || current.pricePublishedAtMs >= prior.pricePublishedAtMs)) {
          return [current];
        }
        if (prior === undefined) return [];
        return [{ ...prior, priceStale: stats.status === 'rejected' || !isPhoenixPriceCurrent(prior) }];
      });
      const failed = catalog.status === 'rejected' || stats.status === 'rejected';
      failures = failed ? failures + 1 : 0;
      publish({ markets, snapshots, status: failed ? 'error' : 'ready' });
    } catch {
      if (abort.signal.aborted) return;
      failures += 1;
      publish({
        ...state,
        snapshots: state.snapshots.map((snapshot) => ({ ...snapshot, priceStale: true })),
        status: 'error',
      });
    } finally {
      if (!abort.signal.aborted) {
        const delay = Math.min(30_000, REFRESH_MS * 2 ** Math.min(3, failures));
        timer = setTimeout(() => void load(), delay);
      }
    }
  };

  void load();
  return () => {
    abort.abort();
    clearTimeout(timer);
  };
}

export function usePhoenixMarkets(
  apiOrigin: string,
  _assetOrigin: string,
  _wsOrigin: string,
  enabled = true,
): PhoenixVenueSnapshotState {
  useSettledFocusEffect(useCallback(
    () => enabled && apiOrigin.length > 0 ? retain(apiOrigin) : undefined,
    [apiOrigin, enabled],
  ));
  return useSyncExternalStore(subscribe, getSnapshot);
}
