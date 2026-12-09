import { useCallback, useEffect, useRef, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import { reconcilePendingTradeAction, WALLET_SWAP_FAST_STATUS_WINDOW_MS } from '@/integrations/perps/tradeActionRecovery';
import { SWAP_PRICE_MOVED } from '@/integrations/solana/jupiterSwapFailure';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';
import { swapNotice } from '@/features/portfolio/hooks/swapNoticeSummary';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';

const POLL_INTERVAL_MS = 3_000;
const FAST_POLL_INTERVAL_MS = 500;
const ERROR_RETRY_INTERVAL_MS = 5_000;

export type WalletSwapRecovery = ReturnType<typeof useWalletSwapRecovery>;

type LiveSwapRelay = {
  readonly isActive: () => boolean;
  readonly signedAtMs: number;
  readonly traceId: string;
};

export function useWalletSwapRecovery({
  onBalancesChanged,
  owner,
  rpcUrl,
  signer,
}: {
  readonly onBalancesChanged: () => void;
  readonly owner: string | null;
  readonly rpcUrl: string | null;
  readonly signer: GatewayRequestSigner | null;
}) {
  const key = recoveryKey(owner, rpcUrl, signer);
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  const [confirmedSignature, setConfirmedSignature] = useState<string | null>(null);
  const resolvedKeyRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  const noticeOwner = useRef<string | null>(null);
  const errorNoticeOwner = useRef<string | null>(null);
  const activeKey = useRef(key);
  const progress = useRef<(() => void) | null>(null);
  const inFlightRelay = useRef<LiveSwapRelay | null>(null);

  const stopProgress = useCallback(() => {
    if (key !== activeKey.current) return;
    progress.current?.();
    progress.current = null;
  }, [key]);

  const startProgress = useCallback(() => {
    if (key === null || key !== activeKey.current) return;
    progress.current = showAppProgressToast('Swapping…');
  }, [key]);

  useEffect(() => {
    activeKey.current = key;
    setConfirmedSignature(null);
    return () => {
      stopProgress();
      activeKey.current = null;
      inFlightRelay.current = null;
    };
  }, [key, stopProgress]);

  useEffect(() => {
    if (key === null || owner === null || rpcUrl === null || signer === null) {
      resolvedKeyRef.current = null;
      pendingRef.current = false;
      setResolvedKey(null);
      setPending(false);
      return undefined;
    }

    const controller = new AbortController();
    const notificationScope = captureInAppNotificationScope();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      if (controller.signal.aborted) return;
      let correlationSignature: string | null = null;
      let submittedAtMs: number | null = null;
      const schedulePoll = (fallbackInterval: number) => {
        const ageMs = submittedAtMs === null ? Infinity : Date.now() - submittedAtMs;
        const recent = ageMs >= 0 && ageMs < WALLET_SWAP_FAST_STATUS_WINDOW_MS;
        retryTimer = setTimeout(poll, recent ? FAST_POLL_INTERVAL_MS : fallbackInterval);
      };
      void reconcilePendingTradeAction({
        owner,
        provider: 'wallet',
        rpcUrl,
        signal: controller.signal,
        signer,
        isSwapRelayActive: () => inFlightRelay.current?.isActive() ?? false,
        onRecord: (record) => {
          correlationSignature = record.signature;
          submittedAtMs = record.updatedAtMs;
        },
      }).then((status) => {
        if (controller.signal.aborted) return;
        resolvedKeyRef.current = key;
        setResolvedKey(key);
        errorNoticeOwner.current = null;
        if (status === 'none' || status === 'expired') {
          inFlightRelay.current = null;
          const wasPending = pendingRef.current;
          pendingRef.current = false;
          noticeOwner.current = null;
          setPending(false);
          if (status === 'expired') {
            if (correlationSignature === null) {
              showAppToast({ outcome: 'error', message: 'Swap expired. Try again.' });
            } else {
              publishInAppNotification({
                correlations: [{ namespace: 'solana-transaction', value: correlationSignature }],
              ...swapNotice(correlationSignature),
                kind: 'wallet', outcome: 'error', status: 'failed', scopeToken: notificationScope,
                title: 'Swap expired', message: 'The swap expired before confirmation.',
                toast: 'Swap expired. Try again.',
              });
            }
          } else if (wasPending && correlationSignature === null) {
            showAppToast({ outcome: 'error', message: 'Swap failed. Try again.' });
          }
          if (status === 'expired' || wasPending) stopProgress();
          return;
        }
        if (status === 'confirmed') {
          publishConfirmedPortfolioActivity(owner, 'swap');
          const relay = inFlightRelay.current;
          inFlightRelay.current = null;
          if (relay !== null) {
            logTradeTiming({ action: 'swap', provider: 'wallet', traceId: relay.traceId },
              'signed_to_chain_confirmation', relay.signedAtMs, 'ok');
          }
          setConfirmedSignature(correlationSignature);
          pendingRef.current = false;
          noticeOwner.current = null;
          setPending(false);
          if (correlationSignature !== null) {
            publishInAppNotification({
              correlations: [{ namespace: 'solana-transaction', value: correlationSignature }],
              ...swapNotice(correlationSignature),
              kind: 'wallet', outcome: 'success', status: 'settled',
              scopeToken: notificationScope,
              title: 'Swap confirmed', message: 'Swap confirmed.',
            });
          } else {
            showAppToast({
              outcome: 'success',
              message: 'Balances updated.',
            });
          }
          onBalancesChanged();
          stopProgress();
          return;
        }

        pendingRef.current = true;
        setPending(true);
        if (noticeOwner.current !== owner) {
          noticeOwner.current = owner;
          if (correlationSignature !== null) {
            publishInAppNotification({
              correlations: [{ namespace: 'solana-transaction', value: correlationSignature }],
              ...swapNotice(correlationSignature),
              kind: 'wallet', outcome: 'info', status: 'submitted',
              scopeToken: notificationScope,
              title: 'Swap confirming', message: 'Swap is still confirming.',
            });
          } else {
            showAppToast({
              outcome: 'info',
              message: 'Swap is still confirming.',
            });
          }
        }
        schedulePoll(POLL_INTERVAL_MS);
      }).catch((cause) => {
        if (controller.signal.aborted) return;
        resolvedKeyRef.current = key;
        const priceMoved = cause instanceof TransactionSigningError && cause.code === SWAP_PRICE_MOVED;
        if (priceMoved || (cause instanceof TransactionSigningError && cause.code === 'transaction_failed')) {
          inFlightRelay.current = null;
          pendingRef.current = false;
          noticeOwner.current = null;
          setResolvedKey(key);
          setPending(false);
          if (correlationSignature !== null) {
            publishInAppNotification({
              correlations: [{ namespace: 'solana-transaction', value: correlationSignature }],
              ...swapNotice(correlationSignature),
              kind: 'wallet', outcome: 'error', status: 'failed',
              scopeToken: notificationScope,
              title: priceMoved ? 'Swap price moved' : 'Swap failed',
              message: priceMoved ? 'The swap fell below the approved minimum.' : 'The swap failed on Solana.',
              toast: priceMoved ? 'Swap price moved.' : 'Swap failed. Try again.',
            });
          }
          onBalancesChanged();
          stopProgress();
          return;
        }
        pendingRef.current = true;
        setResolvedKey(key);
        setPending(true);
        if (errorNoticeOwner.current !== owner) {
          errorNoticeOwner.current = owner;
          if (correlationSignature !== null) {
            publishInAppNotification({
              correlations: [{ namespace: 'solana-transaction', value: correlationSignature }],
              ...swapNotice(correlationSignature),
              kind: 'wallet', outcome: 'info', status: 'submitted',
              scopeToken: notificationScope,
              title: 'Swap recovery paused',
              message: 'The submitted swap could not be reconciled yet.',
            });
          } else {
            showAppToast({
              outcome: 'error',
              message: toastReason(cause, 'Swap check paused.'),
            });
          }
        }
        schedulePoll(ERROR_RETRY_INTERVAL_MS);
      });
    };

    poll();

    return () => {
      controller.abort();
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [key, onBalancesChanged, owner, revision, rpcUrl, signer, stopProgress]);

  const resume = useCallback((relay: LiveSwapRelay) => {
    if (key === null || key !== activeKey.current) return;
    inFlightRelay.current = relay;
    resolvedKeyRef.current = key;
    pendingRef.current = true;
    noticeOwner.current = owner;
    setResolvedKey(key);
    setPending(true);
    setRevision((value) => value + 1);
  }, [key, owner]);

  const isBlocked = useCallback(
    () => key !== null &&
      (resolvedKeyRef.current !== key || pendingRef.current),
    [key],
  );
  const checking = key !== null && resolvedKey !== key;
  return {
    blocked: checking || pending, confirmedSignature, isBlocked, pending: !checking && pending,
    resume, startProgress, stopProgress,
  } as const;
}

function recoveryKey(
  owner: string | null,
  rpcUrl: string | null,
  signer: GatewayRequestSigner | null,
): string | null {
  return owner === null || rpcUrl === null || signer === null
    ? null
    : `${owner}\u0000${rpcUrl}\u0000${signer.publicKey}`;
}
