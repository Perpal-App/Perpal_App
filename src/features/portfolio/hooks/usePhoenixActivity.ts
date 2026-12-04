import { PhoenixHttpError } from '@ellipsis-labs/rise';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { fetchPhoenixActivity } from '@/integrations/perps/phoenix/phoenixActivity';
import {
  isPhoenixRateLimited,
} from '@/integrations/perps/phoenix/phoenixApi';
import {
  markPhoenixActivityUnavailable,
  publishPhoenixActivitySnapshot,
  readPhoenixActivitySnapshot,
  subscribePhoenixActivitySnapshot,
} from '@/integrations/perps/phoenix/phoenixActivityStore';

/**
 * Reads the Phoenix history maintained by `PhoenixAccountLifecycleMonitor`.
 *
 * This hook used to be a second automatic owner of the same three endpoints. The root monitor fetched
 * account activity every five seconds while this hook independently fetched on focus, so opening or
 * returning from the public-wallet signing prompt produced a `latest` and a `backfill` pass over the
 * same history. The coordinator usually served one from cache, but both passes still parsed, merged,
 * published, logged and could abort each other's visible lifecycle during focus changes.
 *
 * The root monitor is mounted above navigation and already owns foreground catch-up, polling, backoff,
 * checkpointing and publication. A screen should subscribe to that result, not recreate its lifecycle.
 * The only write path kept here is an explicit Retry press: it performs one forced network refresh and
 * publishes through the same store. That preserves the control's meaning without restoring a second
 * automatic poller.
 */
export function usePhoenixActivity(apiOrigin: string, account: string) {
  const request = useRef<AbortController | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => subscribePhoenixActivitySnapshot(apiOrigin, account, listener),
    [account, apiOrigin],
  );
  const read = useCallback(
    () => readPhoenixActivitySnapshot(apiOrigin, account),
    [account, apiOrigin],
  );
  const state = useSyncExternalStore(subscribe, read, read);

  useEffect(() => () => request.current?.abort(), [account, apiOrigin]);

  const refresh = useCallback(() => {
    if (account.length === 0 || apiOrigin.length === 0) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const current = readPhoenixActivitySnapshot(apiOrigin, account);

    void fetchPhoenixActivity(
      apiOrigin,
      account,
      controller.signal,
      current.data === null || current.data.incomplete ? 'backfill' : 'latest',
      'network',
    ).then((activity) => {
      if (controller.signal.aborted || request.current !== controller) return;
      publishPhoenixActivitySnapshot({ account, activity, apiOrigin });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted || request.current !== controller) return;
      markPhoenixActivityUnavailable({
        account,
        apiOrigin,
        rateLimited: isPhoenixRateLimited(cause),
      });
      if (__DEV__ && !isPhoenixRateLimited(cause)) {
        console.warn(
          '[Perpal activity refresh failed]',
          cause instanceof PhoenixHttpError
            ? {
                errorCode: cause.code,
                errorName: cause.name,
                status: cause.status,
              }
            : { errorName: cause instanceof Error ? cause.name : typeof cause },
        );
      }
    }).finally(() => {
      if (request.current === controller) request.current = null;
    });
  }, [account, apiOrigin]);

  return { refresh, state };
}
