import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  publishPhoenixPortfolioSnapshot,
  readPhoenixPortfolioSnapshot,
  refreshPhoenixPortfolioSnapshot,
  subscribePhoenixPortfolioSnapshot,
  type PhoenixPortfolioStoreSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolioStore';
const EMPTY: PhoenixPortfolioStoreSnapshot = {
  data: null,
  status: 'loading',
  updatedAtMs: 0,
};

/**
 * Market-ticket adapter over the same Phoenix account snapshot used by Portfolio and Home.
 *
 * The removed module cache was the reason a newly opened market could render the old zero after a
 * deposit had already appeared elsewhere. A fresh read on open still protects decision freshness, but
 * it now publishes into one account-keyed store, so a mounted ticket also changes the instant any other
 * owner observes the credit.
 */
export function usePhoenixTicketPortfolio(input: {
  readonly account: string | null;
  readonly apiOrigin: string;
  readonly enabled: boolean;
}) {
  const subscribe = useCallback((listener: () => void) => (
    input.account === null || input.apiOrigin.length === 0
      ? () => undefined
      : subscribePhoenixPortfolioSnapshot(input.apiOrigin, input.account, listener)
  ), [input.account, input.apiOrigin]);
  const read = useCallback(() => (
    input.account === null || input.apiOrigin.length === 0
      ? EMPTY
      : readPhoenixPortfolioSnapshot(input.apiOrigin, input.account)
  ), [input.account, input.apiOrigin]);
  const state = useSyncExternalStore(subscribe, read, read);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (!input.enabled || input.account === null || input.apiOrigin.length === 0) {
      setChecking(false);
      return undefined;
    }
    setChecking(true);
    const account = input.account;
    const abort = new AbortController();

    // Account display and command recovery are independent. Starting them together means a long
    // paginated recovery scan cannot hold the current balance behind it; order submission remains
    // separately guarded by the command/recovery owners.
    void refreshPhoenixPortfolioSnapshot({
      account,
      apiOrigin: input.apiOrigin,
      forceNetwork: true,
      signal: abort.signal,
    }).catch(() => undefined).finally(() => {
      if (!abort.signal.aborted) setChecking(false);
    });

    return () => abort.abort();
  }, [input.account, input.apiOrigin, input.enabled]);

  const refresh = useCallback(() => {
    if (input.account === null || input.apiOrigin.length === 0) return;
    void refreshPhoenixPortfolioSnapshot({
      account: input.account,
      apiOrigin: input.apiOrigin,
      forceNetwork: true,
    }).catch(() => undefined);
  }, [input.account, input.apiOrigin]);

  const update = useCallback((next: PhoenixPortfolioSnapshot) => {
    if (input.account === null) return;
    publishPhoenixPortfolioSnapshot({
      account: input.account,
      apiOrigin: input.apiOrigin,
      snapshot: next,
    });
  }, [input.account, input.apiOrigin]);

  return {
    checking,
    failed: state.status === 'error',
    portfolio: state.data,
    refresh,
    update,
  };
}

