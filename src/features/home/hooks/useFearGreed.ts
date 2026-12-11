import { useCallback, useState } from 'react';
import { useSettledFocusEffect } from '@/navigation/useSettledFocusEffect';

import {
  fetchFearGreedIndex,
  type FearGreedIndex,
} from '@/integrations/market-data/fearGreed';

const REFRESH_INTERVAL_MS = 60 * 1_000;

export type FearGreedState = {
  readonly data: FearGreedIndex | null;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
};

export function useFearGreed(url: string, enabled = true): FearGreedState {
  const [state, setState] = useState<FearGreedState>(() => ({
    data: null,
    status: url.length === 0 ? 'idle' : 'loading',
  }));

  useSettledFocusEffect(useCallback(() => {
    if (url.length === 0) return undefined;
    let active = true;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Unchanged on a return: keep the same state object, so nothing redraws.
    setState((current) => {
      const status = current.data === null ? 'loading' : 'ready';
      return current.status === status ? current : { data: current.data, status };
    });

    const refresh = async () => {
      controller = new AbortController();

      try {
        const data = await fetchFearGreedIndex(url, controller.signal);
        if (active) setState({ data, status: 'ready' });
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        if (__DEV__) {
          console.warn('[Perpal Fear and Greed failed]', {
            error: cause instanceof Error ? cause.message : typeof cause,
          });
        }
        setState((current) => ({
          data: current.data,
          status: current.data === null ? 'error' : 'ready',
        }));
      } finally {
        if (active) timer = setTimeout(() => void refresh(), REFRESH_INTERVAL_MS);
      }
    };

    void refresh();

    return () => {
      active = false;
      controller?.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [url]), enabled);

  return state;
}
