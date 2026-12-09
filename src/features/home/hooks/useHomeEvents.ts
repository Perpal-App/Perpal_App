import { useCallback, useSyncExternalStore } from 'react';

import { HOME_EVENTS_REFRESH_MS, readHomeEvents, subscribeHomeEvents, warmHomeEvents } from '@/integrations/market-data/homeEvents';
import { useSettledFocusEffect } from '@/navigation/useSettledFocusEffect';

export function useHomeEvents(url: string) {
  const read = useCallback(() => readHomeEvents(url), [url]);
  const events = useSyncExternalStore(subscribeHomeEvents, read, read);
  useSettledFocusEffect(useCallback(() => {
    if (url.length === 0) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const ok = await warmHomeEvents(url);
      if (active) timer = setTimeout(() => void refresh(), ok ? HOME_EVENTS_REFRESH_MS : 30_000);
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [url]));
  return events;
}
