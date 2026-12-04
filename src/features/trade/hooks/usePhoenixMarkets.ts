import { useFocusEffect } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import {
  fetchPhoenixMarketBundle,
  fetchPhoenixPrice,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import { PHOENIX_LAUNCH_MARKET } from '@/integrations/perps/phoenix/phoenixClient';

export type PhoenixVenueState = 'idle' | 'loading' | 'ready' | 'error';
export type PhoenixVenueSnapshotState = {
  readonly markets: readonly PhoenixMarket[];
  readonly snapshots: readonly PhoenixMarketSnapshot[];
  readonly status: PhoenixVenueState;
};

const REFRESH_MS = 4_000;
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

function retain(apiOrigin: string, assetOrigin: string): () => void {
  if (origin !== apiOrigin) {
    stop?.();
    stop = null;
    origin = apiOrigin;
    publish(EMPTY);
  }
  clearTimeout(linger);
  holders += 1;
  if (stop === null) stop = poll(apiOrigin, assetOrigin);

  return () => {
    holders -= 1;
    if (holders !== 0) return;
    linger = setTimeout(() => {
      stop?.();
      stop = null;
    }, 3_000);
  };
}

function poll(apiOrigin: string, assetOrigin: string): () => void {
  const abort = new AbortController();
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (state.markets.length === 0) publish({ ...EMPTY, status: 'loading' });

  const load = async () => {
    try {
      if (AppState.currentState === 'background') return;
      const bundle = state.markets.length === 0
        ? await fetchPhoenixMarketBundle(apiOrigin, assetOrigin, abort.signal)
        : {
            markets: state.markets,
            snapshots: [await fetchPhoenixPrice(apiOrigin, PHOENIX_LAUNCH_MARKET, abort.signal)],
          };
      if (abort.signal.aborted) return;
      failures = 0;
      const receivedAt = bundle.snapshots[0]?.pricePublishedAtMs ?? 0;
      const previousAt = state.snapshots[0]?.pricePublishedAtMs ?? 0;
      if (receivedAt >= previousAt) publish({ ...bundle, status: 'ready' });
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
  assetOrigin: string,
  _wsOrigin: string,
  enabled = true,
): PhoenixVenueSnapshotState {
  useFocusEffect(useCallback(
    () => enabled && apiOrigin.length > 0 ? retain(apiOrigin, assetOrigin) : undefined,
    [apiOrigin, assetOrigin, enabled],
  ));
  return useSyncExternalStore(subscribe, getSnapshot);
}
