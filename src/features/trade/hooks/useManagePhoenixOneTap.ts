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
        const reserve = `${formatAmount(amountFromBaseUnits(review.transfer, 9))} SOL`;
        // One line a row, each with its object: what is set aside, what the change costs (gas), and how
        // the SOL comes back. The wallet's own prompt follows, so the action is one short verb.
        const approved = await askConfirm(enable ? {
          title: 'One-tap trading',
          intro: { icon: 'bolt', text: 'Place orders here without a wallet prompt each time.' },
          rows: [
            { icon: 'coins', label: 'Fee reserve', value: reserve },
            { icon: 'fuel', label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
            { icon: 'retry', label: 'Reserve back', value: 'When turned off' },
          ],
          confirm: { label: 'Turn on', enabled: true },
          tone: 'accent',
        } : {
          title: 'Turn off one-tap',
          intro: { icon: 'shield', text: 'Orders ask your wallet again. Your reserve comes back.' },
          rows: [
            { icon: 'coins', label: 'Reserve back', value: reserve },
            { icon: 'fuel', label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
          ],
          confirm: { label: 'Turn off', enabled: true },
          tone: 'negative',
        }, abort.signal);
        // Each toast is one line on the narrowest phone (`TOAST_MESSAGE_LIMIT`, 30 characters).
        if (approved) stopProgress = showAppProgressToast(enable ? 'Turning on one-tap…' : 'Turning off one-tap…');
        return approved;
      }, abort.signal);
      if (!abort.signal.aborted && confirmed) {
        stopProgress();
        requestWalletBalanceRefresh(owner);
        showAppToast({ outcome: 'success', message: enable ? 'One-tap trading is on' : 'One-tap trading is off' });
      }
    } catch (cause) {
      if (!abort.signal.aborted) {
        stopProgress();
        showAppToast({ outcome: 'error', message: toastReason(cause, 'One-tap didn’t change. Retry.') });
      }
    } finally {
      stopProgress();
      controller.current = null;
    }
  };
}
