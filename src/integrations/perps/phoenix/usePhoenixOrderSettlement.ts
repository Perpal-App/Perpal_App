import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  captureInAppNotificationScope, publishInAppNotification, readInAppNotificationStatus,
} from '@/storage/inAppNotifications';

import { recoverPhoenixSubmission } from './phoenixOrderTracking';
import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import { retainPhoenixTrader } from './phoenixTraderLive';

export function usePhoenixOrderSettlement(input: {
  readonly account: string | null;
  readonly apiOrigin: string;
  readonly onConfirmed: (account: string) => void;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner | null;
}) {
  const { account, apiOrigin, onConfirmed, rpcUrl, signer } = input;
  useEffect(() => {
    if (account === null || signer === null || !apiOrigin || !rpcUrl) return;
    let active: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let liveTimer: ReturnType<typeof setTimeout> | undefined;
    let releaseTrader: (() => void) | undefined;
    const scopeToken = captureInAppNotificationScope();

    const stop = () => {
      active?.abort();
      active = undefined;
      clearTimeout(timer);
      clearTimeout(liveTimer);
      liveTimer = undefined;
      releaseTrader?.();
      releaseTrader = undefined;
    };
    const start = () => {
      if (active !== undefined) return;
      active = new AbortController();
      const { signal } = active;
      let wantedSlot = 0;
      const readLiveUpdate = () => {
        if (liveTimer !== undefined || signal.aborted) return;
        liveTimer = setTimeout(() => {
          const slot = wantedSlot;
          void refreshPhoenixPortfolioSnapshot({
            account, apiOrigin, signal, minimumSlot: slot,
          }).catch(() => undefined).finally(() => {
            if (signal.aborted) return;
            liveTimer = undefined;
            if (wantedSlot > slot) readLiveUpdate();
          });
        }, 500);
      };
      releaseTrader = retainPhoenixTrader(apiOrigin, account, (slot) => {
        wantedSlot = slot;
        readLiveUpdate();
      });
      const recover = async () => {
        try {
          const result = await recoverPhoenixSubmission({ account, apiOrigin, rpcUrl, signer, signal });
          if (result === null || signal.aborted) return;
          const correlation = { namespace: 'phoenix-order', value: result.clientOrderId } as const;
          const correlations = [correlation, { namespace: 'solana-transaction', value: result.signature }] as const;
          const current = readInAppNotificationStatus(correlation);
          if (result.status === 'pending') {
            if (current === null && result.symbol !== undefined) {
              publishInAppNotification({
                correlations,
                kind: 'trade',
                message: 'Checking the order on Solana.',
                outcome: 'info',
                scopeToken,
                status: 'submitted',
                title: 'Order status pending',
                toast: 'Order confirming…',
                tokens: [result.symbol],
                trade: { symbol: result.symbol },
              });
            }
            return;
          }
          const confirmed = result.status === 'confirmed';
          if (confirmed) {
            onConfirmed(account);
            void refreshPhoenixPortfolioSnapshot({
              account, apiOrigin, signal, forceNetwork: true,
              ...(result.confirmedSlot === undefined ? {} : { minimumSlot: result.confirmedSlot }),
            })
              .catch(() => undefined);
          }
          if (current === 'confirmed' || current === 'filled') return;
          if (result.delegation !== undefined) {
            publishInAppNotification({
              correlations, scopeToken, kind: 'wallet',
              outcome: confirmed ? 'success' : 'error',
              status: confirmed ? 'confirmed' : 'failed',
              title: confirmed
                ? result.delegation === 'enable' ? 'One-tap trading enabled' : 'One-tap trading revoked'
                : 'One-tap trading update failed',
              message: confirmed ? 'Solana confirmed the access update.' : 'Check trading access before trying again.',
            });
            return;
          }
          publishInAppNotification({
            correlations,
            kind: 'trade',
            message: confirmed ? 'Solana confirmed the transaction.'
              : result.status === 'failed' ? 'The transaction failed on-chain.'
                : result.status === 'rejected' ? 'Solana rejected the order.' : 'The transaction expired.',
            outcome: confirmed ? 'info' : 'error',
            scopeToken,
            status: confirmed ? 'confirmed' : 'failed',
            title: confirmed ? 'Order transaction confirmed' : 'Order failed',
          });
        } catch {
          // The stored signature stays available through network errors.
        } finally {
          if (!signal.aborted) timer = setTimeout(() => void recover(), 2_000);
        }
      };
      void recover();
    };
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
      else stop();
    });
    if (AppState.currentState === null || AppState.currentState === 'active') start();
    return () => { stop(); listener.remove(); };
  }, [account, apiOrigin, onConfirmed, rpcUrl, signer]);
}
