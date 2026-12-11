import { useEffect, useRef } from 'react';

import { askConfirm } from '@/components/ui/ConfirmQuestion';
import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import type { TradingSession } from '@/wallet/trading/TradingSessionContext';

export function useManagePhoenixOneTap(session: TradingSession) {
  const controller = useRef<AbortController | null>(null);
  const { mainWalletAddress: owner, phoenixOneTap } = session;
  useEffect(() => () => controller.current?.abort(), [owner]);

  return async (enable: boolean) => {
    if (owner === null || phoenixOneTap == null || controller.current !== null) return;
    const abort = new AbortController();
    controller.current = abort;
    let stopProgress = () => {};
    try {
      const confirmed = await phoenixOneTap.manage(enable, async (review) => {
        const approved = await askConfirm({
          title: enable ? 'Enable one-tap trading' : 'Revoke one-tap trading',
          rows: [
            { label: enable ? 'Fee reserve' : 'SOL returning',
              value: `${formatAmount(amountFromBaseUnits(review.transfer, 9))} SOL` },
            { label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
            ...(enable ? [{ label: 'Access', value: 'Phoenix cross-margin orders on this device', stacked: true as const },
              { label: 'Fee reserve recovery', value: 'Revoke on this device before reinstalling', stacked: true as const }] : []),
          ],
          confirm: { label: enable ? 'Enable in wallet' : 'Revoke in wallet', enabled: true },
          tone: enable ? 'accent' : 'negative',
        }, abort.signal);
        if (approved) stopProgress = showAppProgressToast(enable ? 'Enabling one-tap trading…' : 'Revoking trading access…');
        return approved;
      }, abort.signal);
      if (!abort.signal.aborted && confirmed) {
        stopProgress();
        requestWalletBalanceRefresh(owner);
        showAppToast({ outcome: 'success', message: enable ? 'One-tap trading enabled.' : 'One-tap trading revoked.' });
      }
    } catch (cause) {
      if (!abort.signal.aborted) {
        stopProgress();
        showAppToast({ outcome: 'error', message: toastReason(cause, 'Check one-tap trading status.') });
      }
    } finally {
      stopProgress();
      controller.current = null;
    }
  };
}
