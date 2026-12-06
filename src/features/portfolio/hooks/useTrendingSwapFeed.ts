import { useEffect, useState } from 'react';
import { fetchTrendingSwapPage } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapSource, TrendingSwapToken } from '@/integrations/solana/swapTokenCatalogProtocol';

type Feed = {
  readonly tokens: readonly TrendingSwapToken[];
  /** Consecutive failed attempts; 0 once a load succeeds. */
  readonly failures: number;
  readonly loading: boolean;
};
const NO_TOKENS: readonly TrendingSwapToken[] = [];
/** Retries back off 2 s, 4 s, 8 s … up to 30 s, while the picker stays open. */
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 30_000;
/** Past this many failures in a row the list says it is unavailable (it keeps retrying behind that). */
const FAILURES_BEFORE_NOTICE = 3;

/**
 * One of the picker's screened lists, loaded and kept loaded on its own while the picker is open:
 * no buttons. A failed load retries automatically with backoff and a little jitter; a list that has
 * loaded stays on screen while it refreshes; switching lists shows that list's own state. The gateway
 * and the catalog client each cache for a minute, so moving between filters is instant after the
 * first load. Everything stops when the picker closes.
 */
export function useTrendingSwapFeed(origin: string | null, source: TrendingSwapSource, active: boolean) {
  const key = `${origin}|${source}`;
  const [feeds, setFeeds] = useState<ReadonlyMap<string, Feed>>(new Map());
  useEffect(() => {
    if (!active || origin === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const update = (change: (feed: Feed) => Feed) => setFeeds((current) => {
      const previous = current.get(key) ?? { tokens: NO_TOKENS, failures: 0, loading: true };
      return new Map(current).set(key, change(previous));
    });
    const load = () => {
      update((feed) => ({ ...feed, loading: true }));
      void fetchTrendingSwapPage(origin, source, controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        failures = 0;
        update(() => ({ tokens: result.tokens, failures: 0, loading: false }));
      }).catch(() => {
        if (controller.signal.aborted) return;
        failures += 1;
        update((feed) => ({ ...feed, failures, loading: false }));
        const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (failures - 1)) * (1 + Math.random() * 0.2);
        timer = setTimeout(load, delay);
      });
    };
    load();
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active, key, origin, source]);
  const feed = feeds.get(key);
  const failures = feed?.failures ?? 0;
  return {
    tokens: feed?.tokens ?? NO_TOKENS,
    // Still trying: a first load, or a retry that has not yet given up showing placeholders.
    loading: origin !== null && (feed === undefined || feed.loading || (failures > 0 && failures < FAILURES_BEFORE_NOTICE)),
    unavailable: failures >= FAILURES_BEFORE_NOTICE,
  };
}
