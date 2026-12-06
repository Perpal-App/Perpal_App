import { useCallback, useEffect, useRef, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { SwapAmountMode, SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import {
  prepareMaximumWalletStablecoinSwap,
  prepareWalletStablecoinSwap,
  type WalletStablecoinSwapPlan,
} from '@/integrations/solana/walletStablecoinSwap';

const PREPARE_DEBOUNCE_MS = 450;
const REFRESH_MARGIN_MS = 1_000;
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 15_000;

type PreparationResult =
  | { readonly kind: 'ready'; readonly plan: WalletStablecoinSwapPlan }
  | { readonly kind: 'refreshing'; readonly plan: WalletStablecoinSwapPlan }
  | { readonly kind: 'error'; readonly error: unknown };

export function usePreparedWalletSwap({
  amount, enabled, from, mode, owner, quoteCycle, rpcUrl, signer, solBalance, sourceBalance, swapBuildUrl, to,
}: {
  readonly amount: bigint | null;
  readonly enabled: boolean;
  readonly from: SwapToken;
  readonly mode: SwapAmountMode;
  readonly owner: string | null;
  readonly quoteCycle: number;
  readonly rpcUrl: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly solBalance: bigint | null;
  readonly sourceBalance: bigint | null;
  readonly swapBuildUrl: string | null;
  readonly to: SwapToken;
}) {
  const [revision, setRevision] = useState(0);
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly cycle: number;
    readonly result: PreparationResult;
  } | null>(null);
  const currentCycle = useRef(quoteCycle);
  const refreshInBackground = useRef<(() => void) | null>(null);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const key = [
    owner, signer?.publicKey, from.mint, from.decimals, to.mint, to.decimals,
    mode, amount, sourceBalance, solBalance, revision,
  ].join(':');
  const canPrepare = enabled && amount !== null && amount > 0n &&
    owner !== null && signer !== null && rpcUrl !== null && swapBuildUrl !== null;

  useEffect(() => {
    if (!canPrepare || amount === null) return;
    const amountBaseUnits = amount;
    const controller = new AbortController();
    const preparation = { from, to, owner, requestSigner: signer, rpcUrl, swapBuildUrl, signal: controller.signal };
    let timer = setTimeout(() => void prepare(), PREPARE_DEBOUNCE_MS);
    let preparing = false;
    let retryDelay = RETRY_BASE_MS;

    async function prepare() {
      if (controller.signal.aborted || preparing) return;
      clearTimeout(timer);
      preparing = true;
      setResolved((current) => {
        if (current?.key !== key) return null;
        if (current.result.kind !== 'ready') return current;
        return { ...current, result: { kind: 'refreshing', plan: current.result.plan } };
      });
      try {
        const plan = mode === 'max'
          ? await prepareMaximumWalletStablecoinSwap(preparation)
          : await prepareWalletStablecoinSwap({ ...preparation, amountBaseUnits });
        if (controller.signal.aborted) return;
        retryDelay = RETRY_BASE_MS;
        // A build can finish across a quote refresh. Its verified transaction is still usable
        // in the current cycle, subject to its own expiry and the forward quote's deadline.
        setResolved({ key, cycle: currentCycle.current, result: { kind: 'ready', plan } });
        timer = setTimeout(() => void prepare(), Math.max(0, plan.expiresAtMs - Date.now() - REFRESH_MARGIN_MS));
      } catch (error) {
        if (controller.signal.aborted) return;
        setResolved({ key, cycle: currentCycle.current, result: { kind: 'error', error } });
        timer = setTimeout(() => void prepare(), retryDelay * (0.8 + Math.random() * 0.2));
        retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
      } finally {
        preparing = false;
      }
    }

    refreshInBackground.current = () => void prepare();
    return () => {
      refreshInBackground.current = null;
      clearTimeout(timer);
      controller.abort();
    };
  }, [amount, canPrepare, from, key, mode, owner, rpcUrl, signer, swapBuildUrl, to]);

  useEffect(() => {
    currentCycle.current = quoteCycle;
    if (quoteCycle > 0) refreshInBackground.current?.();
  }, [quoteCycle]);

  const result = resolved?.key === key ? resolved.result : null;
  const displayedPlan = result === null || result.kind === 'error' ? null : result.plan;
  const plan = canPrepare && result?.kind === 'ready' &&
    resolved?.cycle === quoteCycle && result.plan.expiresAtMs > Date.now() ? result.plan : null;
  return {
    plan,
    displayedPlan,
    error: result?.kind === 'error' ? result.error : null,
    pending: canPrepare && plan === null && result?.kind !== 'error',
    refresh,
  };
}
