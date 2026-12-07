import { useEffect } from 'react';
import { AppState } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  captureInAppNotificationScope, publishInAppNotification, readInAppNotificationStatus,
} from '@/storage/inAppNotifications';

import { recoverPhoenixSubmission } from './phoenixOrderLifecycle';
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
    let releaseTrader: (() => void) | undefined;
    const scopeToken = captureInAppNotificationScope();

    const stop = () => {
      active?.abort();
      active = undefined;
      clearTimeout(timer);
      releaseTrader?.();
      releaseTrader = undefined;
    };
    const start = () => {
      if (active !== undefined) return;
      active = new AbortController();
      const { signal } = active;
      releaseTrader = retainPhoenixTrader(apiOrigin, account);
      const recover = async () => {
        try {
          const result = await recoverPhoenixSubmission({ account, apiOrigin, rpcUrl, signer, signal });
          if (result === null || signal.aborted) return;
          const correlation = { namespace: 'phoenix-order', value: result.clientOrderId } as const;
          const confirmed = result.status === 'confirmed';
          if (confirmed) {
            onConfirmed(account);
            void refreshPhoenixPortfolioSnapshot({ account, apiOrigin, signal, forceNetwork: true })
              .catch(() => undefined);
          }
          const current = readInAppNotificationStatus(correlation);
          if (current === 'confirmed' || current === 'filled') return;
          publishInAppNotification({
            correlations: [correlation, { namespace: 'solana-transaction', value: result.signature }],
            kind: 'trade',
            message: confirmed ? 'Solana confirmed the transaction.'
              : result.status === 'failed' ? 'The transaction failed on-chain.' : 'The transaction expired.',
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
