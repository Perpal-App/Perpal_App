import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { fetchPhoenixPositionCount } from '@/integrations/perps/phoenix/phoenixPositionCount';

export function usePhoenixPositionCount(apiOrigin: string, account: string | null): number | null {
  const [last, setLast] = useState<{ readonly account: string; readonly origin: string; readonly count: number } | null>(null);

  useFocusEffect(useCallback(() => {
    if (account === null || apiOrigin.length === 0) return undefined;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const refresh = async () => {
      let delay = 30_000;
      try {
        const count = await fetchPhoenixPositionCount(apiOrigin, account, abort.signal);
        if (!abort.signal.aborted) setLast({ account, origin: apiOrigin, count });
        failures = 0;
      } catch (cause) {
        delay = phoenixRetryDelay(cause, ++failures, 4_000, 30_000);
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void refresh(), delay);
    };
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [apiOrigin, account]));

  return last?.account === account && last.origin === apiOrigin ? last.count : null;
}
