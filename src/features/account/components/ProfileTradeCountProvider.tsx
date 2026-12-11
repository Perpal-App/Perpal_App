import { usePathname } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { fetchPhoenixPositionCount } from '@/integrations/perps/phoenix/phoenixPositionCount';
import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { useAppActive } from '@/navigation/useAppActive';
import { readTradeCount, saveTradeCount } from '@/storage/profileStats';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const TradeCount = createContext<number | null>(null);
const PROFILE_REFRESH_MS = 30_000;

/** Fetch as soon as the wallet is known and publish independently of Profile navigation. */
export function ProfileTradeCountProvider({ children }: { readonly children: ReactNode }) {
  const account = useTradingSession().mainWalletAddress;
  const config = readAppConfig();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const active = useAppActive();
  const profileOpen = usePathname() === '/account';
  const shouldPoll = useRef(profileOpen);
  const readRevision = useCallback(() => readConfirmedPortfolioActivity(account, 'perps'), [account]);
  const revision = useSyncExternalStore(subscribeConfirmedPortfolioActivity, readRevision, readRevision);
  const [last, setLast] = useState<{ readonly account: string; readonly count: number } | null>(null);

  useEffect(() => { shouldPoll.current = profileOpen; }, [profileOpen]);

  useEffect(() => {
    const saved = account === null ? null : readTradeCount(account);
    setLast(account === null || saved === null ? null : { account, count: saved });
  }, [account]);

  useEffect(() => {
    if (!active || account === null || apiOrigin.length === 0) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let followUp = revision > 0 && Date.now() - revision < 12_000;
    const scheduleVisibleRefresh = () => {
      timer = setTimeout(() => {
        if (shouldPoll.current) void refresh();
        else scheduleVisibleRefresh();
      }, PROFILE_REFRESH_MS);
    };
    const refresh = async () => {
      if (abort.signal.aborted) return;
      try {
        const count = await fetchPhoenixPositionCount(apiOrigin, account, abort.signal);
        if (abort.signal.aborted) return;
        saveTradeCount(account, count);
        setLast((current) => current?.account === account && current.count === count ? current : { account, count });
        failures = 0;
        if (followUp) {
          followUp = false;
          timer = setTimeout(() => void refresh(), 3_000);
        } else scheduleVisibleRefresh();
      } catch (cause) {
        if (abort.signal.aborted) return;
        const delay = phoenixRetryDelay(cause, ++failures, 4_000, PROFILE_REFRESH_MS);
        if (failures <= 2 || shouldPoll.current) timer = setTimeout(() => void refresh(), delay);
        else scheduleVisibleRefresh();
      }
    };
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [active, apiOrigin, account, revision]);

  return <TradeCount.Provider value={last?.account === account ? last.count : null}>{children}</TradeCount.Provider>;
}

export function usePhoenixPositionCount(): number | null {
  return useContext(TradeCount);
}
