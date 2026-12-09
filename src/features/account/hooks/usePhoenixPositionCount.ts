import { useFocusEffect } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';

import { fetchPhoenixPositionCount } from '@/integrations/perps/phoenix/phoenixPositionCount';
import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { readTradeCount, saveTradeCount } from '@/storage/profileStats';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

/**
 * The account's filled trades, shown at once: the count last read (this session, or saved from the last
 * one) is the first answer, and the venue is read behind it and replaces it when it lands, so Profile never
 * waits on the venue to show a number. Kept fresh every 30 seconds while Profile is in front.
 */
export function usePhoenixPositionCount(apiOrigin: string, account: string | null): number | null {
  const revision = useSyncExternalStore(subscribeConfirmedPortfolioActivity,
    () => readConfirmedPortfolioActivity(account, 'perps'));
  const [last, setLast] = useState<{ readonly account: string; readonly count: number } | null>(() => {
    const saved = account === null ? null : readTradeCount(account);
    return account === null || saved === null ? null : { account, count: saved };
  });

  useFocusEffect(useCallback(() => {
    if (account === null || apiOrigin.length === 0) return undefined;
    const saved = readTradeCount(account);
    if (saved !== null) setLast((current) => (current?.account === account && current.count === saved ? current : { account, count: saved }));
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let followUp = Date.now() - revision < 12_000;
    const refresh = async () => {
      let delay = 30_000;
      try {
        const count = await fetchPhoenixPositionCount(apiOrigin, account, abort.signal);
        if (!abort.signal.aborted) {
          saveTradeCount(account, count);
          setLast((current) => (current?.account === account && current.count === count ? current : { account, count }));
        }
        if (followUp) {
          followUp = false;
          delay = 3_000;
        }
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
  }, [apiOrigin, account, revision]));

  return last?.account === account ? last.count : null;
}
