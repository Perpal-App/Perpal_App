import { useEffect } from 'react';

import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { readPendingTradeAction, subscribePendingTradeActions } from '@/integrations/perps/tradeActionStorage';
import { readSubmittedTransactionStatus } from '@/integrations/solana/transactionConfirmation';
import { useAppActive } from '@/navigation/useAppActive';

/** Observe sends for Portfolio even when their review sheet is closed. */
export function useSendBalanceSettlement(
  owner: string | null,
  otherWallet: string | null,
  rpcUrl: string | null,
  signer: GatewayRequestSigner | null,
): void {
  const appActive = useAppActive();
  useEffect(() => {
    if (!appActive || owner === null || rpcUrl === null || signer === null) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let changed = false;
    let signature: string | null = null;
    let deadline = Date.now() + 10_000;

    const read = async () => {
      if (running || abort.signal.aborted) return;
      clearTimeout(timer);
      running = true;
      changed = false;
      let delay = 0;
      try {
        const record = await readPendingTradeAction(owner, 'wallet-withdrawal');
        if (record === null || abort.signal.aborted) return;
        if (signature !== record.signature) {
          signature = record.signature;
          deadline = Math.min(Date.now() + 90_000, record.expiresAtMs);
        }
        const status = await readSubmittedTransactionStatus({
          rpcUrl, signer, signature: record.signature, signal: abort.signal,
          operation: 'wallet_withdrawal', requireConfirmedFailure: true,
          onConfirmedSlot: (slot) => {
            if (abort.signal.aborted) return;
            requestWalletBalanceRefresh(owner, slot);
            if (otherWallet !== null) requestWalletBalanceRefresh(otherWallet, slot);
          },
        });
        if (status === 'failed' && !abort.signal.aborted) {
          requestWalletBalanceRefresh(owner);
          if (otherWallet !== null) requestWalletBalanceRefresh(otherWallet);
        }
        if ((status === 'not-found' || status === 'processed') && Date.now() < deadline) delay = 1_000;
      } catch {
        if (Date.now() < deadline) delay = 3_000;
      } finally {
        running = false;
        if (!abort.signal.aborted && (changed || delay > 0)) {
          timer = setTimeout(() => void read(), changed ? 0 : delay);
        }
      }
    };

    const unsubscribe = subscribePendingTradeActions((recordOwner, provider) => {
      if (recordOwner !== owner || provider !== 'wallet-withdrawal') return;
      changed = true;
      void read();
    });
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
      unsubscribe();
    };
  }, [appActive, otherWallet, owner, rpcUrl, signer]);
}
