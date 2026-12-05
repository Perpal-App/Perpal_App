import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import {
  fetchMarketBriefing,
  type MarketBriefing,
} from '@/integrations/market-data/marketBriefing';

const REFRESH_INTERVAL_MS = 5 * 60 * 1_000;
/** After a failure, tries again sooner, backing off: 15s, 30s, 60s, then the normal interval. */
const RETRY_DELAYS_MS = [15_000, 30_000, 60_000] as const;

export type MarketBriefingState = {
  readonly data: MarketBriefing | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
};

export function useMarketBriefing(url: string): MarketBriefingState {
  const [state, setState] = useState<MarketBriefingState>({
    data: null,
    status: 'idle',
  });

  useFocusEffect(useCallback(() => {
    if (url.length === 0) return undefined;
    let active = true;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    setState((current) => ({
      data: current.data,
      status: current.data === null ? 'loading' : 'ready',
    }));

    const refresh = async () => {
      controller = new AbortController();
      try {
        const data = await fetchMarketBriefing(url, controller.signal);
        failures = 0;
        if (active) setState({ data, status: 'ready' });
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        failures += 1;
        // A warning, not an error: a news feed being briefly down is expected and recovers on its
        // own, and the last briefing stays on screen meanwhile.
        if (__DEV__) {
          console.warn('[Perpal market briefing unavailable]', {
            attempt: failures,
            error: cause instanceof Error ? cause.message : typeof cause,
          });
        }
        setState((current) => ({ data: current.data, status: current.data === null ? 'error' : 'ready' }));
      } finally {
        if (active) {
          timer = setTimeout(
            () => void refresh(),
            failures === 0 ? REFRESH_INTERVAL_MS : RETRY_DELAYS_MS[failures - 1] ?? REFRESH_INTERVAL_MS,
          );
        }
      }
    };

    void refresh();
    return () => {
      active = false;
      controller?.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [url]));

  return state;
}
