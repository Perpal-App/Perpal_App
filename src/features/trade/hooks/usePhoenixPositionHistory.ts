import type { PositionSummary } from '@ellipsis-labs/rise';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';

import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { fetchRecentPhoenixPositions } from '@/integrations/perps/phoenix/phoenixPositionHistory';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

type Snapshot = {
  readonly scope: string;
  readonly positions: readonly PositionSummary[] | null;
};

const REFRESH_MS = 10_000;

/** Keep the last position history while changing tabs or waiting for a refresh. */
export function usePhoenixPositionHistory(apiOrigin: string, account: string | null, active: boolean) {
  const scope = account === null ? null : `${apiOrigin}\u0000${account}`;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const revision = useSyncExternalStore(subscribeConfirmedPortfolioActivity,
    () => readConfirmedPortfolioActivity(account, 'perps'));

  useFocusEffect(useCallback(() => {
    if (!active || scope === null || account === null) return undefined;
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let followUps = 0;
    const refresh = async () => {
      let delay = REFRESH_MS;
      try {
        const positions = await fetchRecentPhoenixPositions(apiOrigin, account, request.signal);
        if (!request.signal.aborted) setSnapshot({ scope, positions });
        failures = 0;
        if (Date.now() - revision < REFRESH_MS && followUps < 2) {
          delay = 1_250 * 2 ** followUps++;
        }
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
  }, [account, active, apiOrigin, revision, scope]));

  return snapshot?.scope === scope ? snapshot : null;
}
