import { useCallback, useSyncExternalStore } from 'react';

import {
  readPhoenixPortfolioSnapshot,
  subscribePhoenixPortfolioSnapshot,
  type PhoenixPortfolioStoreSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolioStore';

const EMPTY: PhoenixPortfolioStoreSnapshot = {
  data: null,
  status: 'loading',
  updatedAtMs: 0,
};

/**
 * The account's snapshot from the one shared portfolio store, for a surface that only reads it.
 *
 * The root lifecycle monitor owns polling and backfill; subscribing here starts no loop of its own, so a
 * screen can hold several readers of the account without adding a single request.
 */
export function usePhoenixAccountSnapshot(
  apiOrigin: string,
  account: string | null,
): PhoenixPortfolioStoreSnapshot {
  const subscribe = useCallback((listener: () => void) => (
    account === null || apiOrigin.length === 0
      ? () => undefined
      : subscribePhoenixPortfolioSnapshot(apiOrigin, account, listener)
  ), [account, apiOrigin]);
  const read = useCallback(() => (
    account === null || apiOrigin.length === 0 ? EMPTY : readPhoenixPortfolioSnapshot(apiOrigin, account)
  ), [account, apiOrigin]);
  return useSyncExternalStore(subscribe, read, read);
}
