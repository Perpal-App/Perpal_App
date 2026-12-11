import { useCallback, useSyncExternalStore } from 'react';
import { useSettledFocusEffect } from '@/navigation/useSettledFocusEffect';
import { AppState } from 'react-native';

import { isPhoenixRateLimited, phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { PHOENIX_MARKET_READ_DEADLINE_MS } from '@/integrations/perps/phoenix/phoenixClient';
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
  readonly catalogStatus: PhoenixVenueState;
};

const REFRESH_MS = 10_000;
const RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const EMPTY: PhoenixVenueSnapshotState = { markets: [], snapshots: [], status: 'idle', catalogStatus: 'idle' };
const listeners = new Set<() => void>();
let state = EMPTY;
let origin = '';
let retryNotBefore = 0;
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
  if (markets === state.markets && snapshots === state.snapshots &&
      next.status === state.status && next.catalogStatus === state.catalogStatus) return;
  state = { ...next, markets, snapshots };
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
    retryNotBefore = 0;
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
  let active = AppState.currentState === 'active' || AppState.currentState === null;
  let markets = state.markets;
  let marks = new Map(state.snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));
  let catalogStatus = state.catalogStatus === 'idle' ? 'loading' : state.catalogStatus;
  let pricesSettled = state.snapshots.length > 0 || state.status === 'error';
  let expiry: ReturnType<typeof setTimeout> | undefined;

  const publishMarketData = () => {
    clearTimeout(expiry);
    if (!active) return;
    const now = Date.now();
    let nextExpiry = Infinity;
    const snapshots = markets.flatMap(({ venueRef }) => {
      const snapshot = marks.get(venueRef);
      if (snapshot === undefined) return [];
      if (snapshot.priceStale) return [snapshot];
      if (!isPhoenixPriceCurrent(snapshot, now)) {
        const expired = { ...snapshot, priceStale: true };
        marks.set(venueRef, expired);
        return [expired];
      }
      nextExpiry = Math.min(nextExpiry, snapshot.pricePublishedAtMs + PHOENIX_PRICE_MAX_AGE_MS);
      return [snapshot];
    });
    const status = markets.length === 0
      ? catalogStatus
      : nextExpiry !== Infinity ? 'ready' : pricesSettled ? 'error' : 'loading';
    publish({ markets, snapshots, status, catalogStatus });
    if (nextExpiry !== Infinity) expiry = setTimeout(publishMarketData, nextExpiry - now);
  };

  const catalog = createMarketRead({
    active: () => active,
    read: (signal) => fetchPhoenixMarketCatalog(apiOrigin, signal),
    received: (result) => {
      if (markets === result.markets && catalogStatus === 'ready') return;
      markets = result.markets;
      catalogStatus = 'ready';
      publishMarketData();
    },
    failed: () => {
      catalogStatus = 'error';
      publishMarketData();
    },
  });

  const prices = createMarketRead({
    active: () => active,
    read: (signal) => fetchPhoenixMarketSnapshots(apiOrigin, signal),
    received: (incoming) => {
      const next = new Map(incoming.map((snapshot) => [snapshot.venueRef, snapshot]));
      // Keep known marks through partial responses. A late response cannot replace a newer mark.
      for (const { venueRef } of markets) {
        const prior = marks.get(venueRef);
        const current = next.get(venueRef);
        if (prior !== undefined && (current === undefined || prior.pricePublishedAtMs > current.pricePublishedAtMs)) {
          next.set(venueRef, prior);
        }
      }
      marks = next;
      pricesSettled = true;
      publishMarketData();
      return incoming.some((snapshot) => isPhoenixPriceCurrent(snapshot));
    },
    failed: () => {
      pricesSettled = true;
      publishMarketData();
    },
  });

  const refresh = () => {
    publishMarketData();
    void prices.load();
    void catalog.load();
  };
  const pause = () => {
    clearTimeout(expiry);
    prices.pause();
    catalog.pause();
  };
  const foreground = AppState.addEventListener('change', (next) => {
    if (active === (next === 'active')) return;
    active = next === 'active';
    if (active) refresh();
    else pause();
  });
  refresh();
  return () => {
    active = false;
    foreground.remove();
    pause();
  };
}

function createMarketRead<T>({
  active, read, received, failed,
}: {
  readonly active: () => boolean;
  readonly read: (signal: AbortSignal) => Promise<T>;
  readonly received: (result: T) => boolean | void;
  readonly failed: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: AbortController | null = null;
  let failures = 0;

  const retry = (cause: unknown) => {
    const delay = phoenixRetryDelay(cause, ++failures, RETRY_MS, MAX_RETRY_MS);
    if (isPhoenixRateLimited(cause)) {
      const retryAfterMs = (cause.retryAfterSeconds ?? 0) * 1_000;
      retryNotBefore = Math.max(retryNotBefore, Date.now() + Math.max(delay, retryAfterMs));
    }
    return delay;
  };

  const load = async () => {
    if (!active() || pending !== null) return;
    clearTimeout(timer);
    const cooldown = retryNotBefore - Date.now();
    if (cooldown > 0) {
      timer = setTimeout(() => void load(), Math.min(cooldown, MAX_RETRY_MS));
      return;
    }
    const startedAt = performance.now();
    const attempt = new AbortController();
    pending = attempt;
    const deadline = setTimeout(() => attempt.abort(), PHOENIX_MARKET_READ_DEADLINE_MS);
    let rejectAborted: (() => void) | undefined;
    let nextDelay = REFRESH_MS;
    try {
      const interrupted = new Promise<never>((_resolve, reject) => {
        rejectAborted = () => reject(new Error('Market request interrupted.'));
        attempt.signal.addEventListener('abort', rejectAborted, { once: true });
      });
      const result = await Promise.race([Promise.resolve().then(() => read(attempt.signal)), interrupted]);
      if (pending !== attempt) return;
      if (received(result) === false) {
        nextDelay = retry(undefined);
      } else {
        failures = 0;
        // Count download time in the interval so a slow but working link can keep marks fresh.
        nextDelay = Math.max(RETRY_MS, REFRESH_MS - (performance.now() - startedAt));
      }
    } catch (cause) {
      if (pending !== attempt) return;
      failed();
      nextDelay = retry(cause);
    } finally {
      clearTimeout(deadline);
      if (rejectAborted !== undefined) attempt.signal.removeEventListener('abort', rejectAborted);
      if (pending === attempt) {
        pending = null;
        if (active()) timer = setTimeout(() => void load(), nextDelay);
      }
    }
  };

  return {
    load,
    pause() {
      clearTimeout(timer);
      const attempt = pending;
      pending = null;
      attempt?.abort();
      failures = 0;
    },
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
    () => apiOrigin.length > 0 ? retain(apiOrigin) : undefined,
    [apiOrigin],
  ), enabled);
  return useSyncExternalStore(subscribe, getSnapshot);
}
