import { useEffect, useSyncExternalStore } from 'react';

import type { FearGreedState } from '@/features/home/hooks/useFearGreed';

/**
 * The Fear & Greed reading Home last loaded, shared with its card in the tab shell's card host, so the
 * card shows exactly what Home's row shows and never loads it a second time. Memory only.
 */
let current: FearGreedState = { data: null, status: 'idle' };
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Home publishes its reading here as it changes. */
export function usePublishMarketMood(state: FearGreedState): void {
  useEffect(() => {
    current = state;
    for (const listener of listeners) listener();
  }, [state]);
}

export function useMarketMood(): FearGreedState {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
