import { useCallback, useSyncExternalStore } from 'react';

import {
  readPhoenixActivitySnapshot,
  subscribePhoenixActivitySnapshot,
} from '@/integrations/perps/phoenix/phoenixActivityStore';

/** The root account monitor owns Phoenix polling and recovery. */
export function usePhoenixActivity(apiOrigin: string, account: string) {
  const subscribe = useCallback(
    (listener: () => void) => subscribePhoenixActivitySnapshot(apiOrigin, account, listener),
    [account, apiOrigin],
  );
  const read = useCallback(() => readPhoenixActivitySnapshot(apiOrigin, account), [account, apiOrigin]);
  return useSyncExternalStore(subscribe, read, read);
}
