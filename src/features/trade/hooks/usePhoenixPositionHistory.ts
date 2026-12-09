import type { PositionSummary } from '@ellipsis-labs/rise';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { fetchRecentPhoenixPositions } from '@/integrations/perps/phoenix/phoenixPositionHistory';

type Snapshot = {
  readonly scope: string;
  readonly positions: readonly PositionSummary[] | null;
};

const REFRESH_MS = 10_000;

/** Keep the last position history while changing tabs or waiting for a refresh. */
export function usePhoenixPositionHistory(apiOrigin: string, account: string | null, active: boolean) {
  const scope = account === null ? null : `${apiOrigin}\u0000${account}`;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useFocusEffect(useCallback(() => {
    if (!active || scope === null || account === null) return undefined;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const refresh = async () => {
      let delay = REFRESH_MS;
      try {
        const positions = await fetchRecentPhoenixPositions(apiOrigin, account, request.signal);
        if (!request.signal.aborted) setSnapshot({ scope, positions });
        failures = 0;
      } catch (cause) {
        if (!request.signal.aborted) {
          setSnapshot((current) => current?.scope === scope ? current : { scope, positions: null });
        }
        delay = phoenixRetryDelay(cause, ++failures, REFRESH_MS);
      }
      if (!request.signal.aborted) timer = setTimeout(() => void refresh(), delay);
    };
    void refresh();
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [account, active, apiOrigin, scope]));

  return snapshot?.scope === scope ? snapshot : null;
}
