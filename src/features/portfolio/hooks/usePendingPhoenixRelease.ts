import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { readAppConfig } from '@/config/appConfig';
import {
  hasPendingPhoenixWithdrawal, isPhoenixWithdrawalActive, PhoenixReleaseOutcomeError,
  resumePhoenixCollateralWithdrawalToWallet, subscribePhoenixWithdrawal,
} from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { showAppToast } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export function usePendingPhoenixRelease(account: string | null): boolean {
  const [state, setState] = useState<{ account: string; pending: boolean } | null>(null);

  useEffect(() => {
    if (account === null) return;

    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void hasPendingPhoenixWithdrawal(account)
        // Keep the recovery entry available if the saved record could not be read.
        .catch(() => true)
        .then((pending) => {
          if (request === revision) setState({ account, pending });
        });
    };

    const unsubscribe = subscribePhoenixWithdrawal(account, refresh);
    refresh();
    return () => {
      revision++;
      unsubscribe();
    };
  }, [account]);

  return state !== null && state.account === account && state.pending;
}

/** Keep checking an approved release while the app is open, including after a wallet handoff. */
export function useResumeSavedReturn(pending: boolean) {
  const config = readAppConfig();
  const { mainWalletAddress: account, signer } = useTradingSession();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const mint = config.ok ? config.value.perps.usdcMint : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  useEffect(() => {
    if (!pending || account === null || signer === null || apiOrigin.length === 0) return;
    const abort = new AbortController();
    let foreground = AppState.currentState === 'active' || AppState.currentState === null;
    let polling = false;
    let settled = false;
    let delay = 2_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      clearTimeout(timer);
      if (!foreground || polling || settled || abort.signal.aborted || isPhoenixWithdrawalActive(account)) return;
      polling = true;
      try {
        await resumePhoenixCollateralWithdrawalToWallet({ account, apiOrigin, mint, rpcUrl, signal: abort.signal, signer });
        settled = true;
        if (!abort.signal.aborted) showAppToast({ outcome: 'success', message: 'USDC moved to wallet' });
      } catch (cause) {
        if (cause instanceof PhoenixReleaseOutcomeError) {
          settled = true;
          if (!abort.signal.aborted) showAppToast({ outcome: 'error', message: cause.message });
        }
      } finally {
        polling = false;
        if (!settled && foreground && !abort.signal.aborted) {
          timer = setTimeout(() => void poll(), delay);
          delay = Math.min(delay * 2, 10_000);
        }
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      foreground = state === 'active';
      if (foreground) {
        delay = 2_000;
        void poll();
      } else clearTimeout(timer);
    });
    const unsubscribe = subscribePhoenixWithdrawal(account, () => { void poll(); });
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
      subscription.remove();
      unsubscribe();
    };
  }, [account, apiOrigin, mint, pending, rpcUrl, signer]);
}
