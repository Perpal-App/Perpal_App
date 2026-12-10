import { useCallback, useEffect, useMemo, useState } from 'react';

import { GatewayError, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { SolanaRpcError } from '@/integrations/api/signedSolanaRpc';
import { SWAP_PRICE_MOVED } from '@/integrations/solana/jupiterSwapFailure';
import {
  StablecoinSwapError, StablecoinSwapInstructionValidationError, type SwapAmountMode, type SwapToken,
} from '@/integrations/solana/stablecoinSwapTypes';
import { StablecoinSwapLookupTableError } from '@/integrations/solana/stablecoinSwapLookupTables';
import { isPositiveU64String } from '@/integrations/solana/swapExitQuoteProtocol';
import {
  prepareMaximumWalletStablecoinSwap,
  prepareWalletStablecoinSwap,
  type WalletStablecoinSwapPlan,
} from '@/integrations/solana/walletStablecoinSwap';
import { useAppActive } from '@/navigation/useAppActive';

const PREPARE_DEBOUNCE_MS = 120;
const MIN_REFRESH_LEAD_MS = 2_000;
const MAX_REFRESH_LEAD_MS = 10_000;
const REFRESH_BUFFER_MS = 750;
const TRANSIENT_RETRY_MS = 400;
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 15_000;
const NOTIFY_RETRY_DELAY_MS = 8_000;
const QUIET_RETRIES = 2;

type PreparationResult =
  | { readonly kind: 'ready'; readonly plan: WalletStablecoinSwapPlan }
  | { readonly kind: 'refreshing'; readonly plan: WalletStablecoinSwapPlan }
  | { readonly kind: 'retrying'; readonly error: unknown }
  | { readonly kind: 'error'; readonly error: unknown };

export function usePreparedWalletSwap({
  amount, enabled, from, mode, owner, rpcUrl, signer, solBalance, sourceBalance, swapBuildUrl, to,
}: {
  readonly amount: bigint | null;
  readonly enabled: boolean;
  readonly from: SwapToken;
  readonly mode: SwapAmountMode;
  readonly owner: string | null;
  readonly rpcUrl: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly solBalance: bigint | null;
  readonly sourceBalance: bigint | null;
  readonly swapBuildUrl: string | null;
  readonly to: SwapToken;
}) {
  const [revision, setRevision] = useState(0);
  const appActive = useAppActive();
  const [resolved, setResolved] = useState<{
    readonly request: object;
    readonly intent: string;
    readonly result: PreparationResult;
  } | null>(null);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const { mint: inputMint, decimals: inputDecimals, symbol: inputSymbol } = from;
  const { mint: outputMint, decimals: outputDecimals, symbol: outputSymbol } = to;
  const canPrepare = enabled && appActive && amount !== null && isPositiveU64String(amount.toString()) &&
    inputMint !== outputMint && owner !== null && signer !== null && rpcUrl !== null && swapBuildUrl !== null;
  const intent = [owner, rpcUrl, swapBuildUrl, signer?.publicKey, inputMint, inputDecimals, inputSymbol,
    outputMint, outputDecimals, outputSymbol, mode, amount, mode === 'max' ? sourceBalance : ''].join(':');
  const balanceKey = [sourceBalance, solBalance].join(':');
  // Separate consecutive attempts even when the user returns to the same pair and amount.
  const request = useMemo(() => ({ intent, enabled: canPrepare, balanceKey, revision }), [intent, canPrepare, balanceKey, revision, signer]);
  // What the reader asked for: the same pair and amount. A rebuild for anything else (a balance that
  // moved, a manual refresh) keeps showing the last plan for this intent until the new one lands, so the
  // figures built on it update in place instead of dropping to placeholders and back. Display only:
  // `plan`, the one that can be signed, is always the plan for the current key.
  useEffect(() => {
    if (!canPrepare || amount === null) return;
    const amountBaseUnits = amount;
    const controller = new AbortController();
    const preparation = {
      from: { mint: inputMint, decimals: inputDecimals, symbol: inputSymbol, imageUrl: null },
      to: { mint: outputMint, decimals: outputDecimals, symbol: outputSymbol, imageUrl: null },
      owner, requestSigner: signer, rpcUrl, swapBuildUrl,
    };
    let timer = setTimeout(() => void prepare(), PREPARE_DEBOUNCE_MS);
    let retryDelay = RETRY_BASE_MS;
    let failures = 0;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let activePlan: WalletStablecoinSwapPlan | null = null;

    function showRefresh() {
      if (controller.signal.aborted) return;
      setResolved((current) => {
        if (current === null || current.intent !== intent || !('plan' in current.result)) return current;
        return { request, intent, result: { kind: 'refreshing', plan: current.result.plan } };
      });
    }

    async function prepare() {
      if (controller.signal.aborted) return;
      const previous = activePlan;
      const expiresAtMs = previous?.expiresAtMs ?? 0;
      const remainingMs = expiresAtMs - Date.now();
      clearTimeout(expiryTimer);
      if (remainingMs > 0) expiryTimer = setTimeout(showRefresh, remainingMs);
      else showRefresh();

      const started = performance.now();
      const attempt = new AbortController();
      const cancelAttempt = () => attempt.abort();
      controller.signal.addEventListener('abort', cancelAttempt, { once: true });
      try {
        const options = { ...preparation, signal: attempt.signal };
        const plan = mode === 'max'
          ? await prepareMaximumWalletStablecoinSwap(options)
          : await prepareWalletStablecoinSwap({ ...options, amountBaseUnits });
        if (controller.signal.aborted) return;
        if (plan.expiresAtMs <= Date.now()) {
          timer = setTimeout(() => void prepare(), PREPARE_DEBOUNCE_MS);
          return;
        }

        const leadMs = Math.min(MAX_REFRESH_LEAD_MS,
          Math.max(MIN_REFRESH_LEAD_MS, Math.ceil(performance.now() - started) + REFRESH_BUFFER_MS));
        retryDelay = RETRY_BASE_MS;
        failures = 0;
        clearTimeout(expiryTimer);

        activePlan = plan;
        setResolved({ request, intent, result: { kind: 'ready', plan } });
        timer = setTimeout(() => void prepare(),
          Math.max(PREPARE_DEBOUNCE_MS, plan.expiresAtMs - Date.now() - leadMs));
      } catch (error) {
        if (controller.signal.aborted) return;
        failures += 1;
        const errorCode = preparationErrorCode(error);
        const recovering = shouldRetryPreparation(error, errorCode, failures);
        const rateLimited = error instanceof GatewayError ? error.status === 429
          : error instanceof SolanaRpcError && error.code === 'rate_limited';
        const delay = failures === 1 && !rateLimited ? TRANSIENT_RETRY_MS : retryDelay;
        const retryAfterMs = error instanceof GatewayError ? error.retryAfterMs ?? 0 : 0;
        const delayMs = Math.max(retryAfterMs, delay * (1 + Math.random() * 0.2));
        if (failures === 1 || failures === QUIET_RETRIES + 1 || !recovering) {
          console.info('[Perpal swap quote]', JSON.stringify({ errorCode, mode, retrying: recovering, attempt: failures }));
        }
        if (!recovering || failures > QUIET_RETRIES || delayMs >= NOTIFY_RETRY_DELAY_MS) {
          const report = () => {
            if (controller.signal.aborted) return;
            const result = { kind: recovering ? 'retrying' : 'error', error } as const;
            setResolved({ request, intent, result });
          };
          clearTimeout(expiryTimer);
          const expiresInMs = expiresAtMs - Date.now();
          if (expiresInMs > 0) expiryTimer = setTimeout(report, expiresInMs);
          else report();
        }
        if (recovering) {
          timer = setTimeout(() => void prepare(), delayMs);
          if (failures > 1) retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
        }
      } finally {
        controller.signal.removeEventListener('abort', cancelAttempt);
        // A failed branch of a parallel preparation must not leave its siblings running into the retry.
        attempt.abort();
      }
    }

    return () => {
      clearTimeout(timer);
      clearTimeout(expiryTimer);
      controller.abort();
    };
  }, [amount, canPrepare, inputDecimals, inputMint, inputSymbol, intent, mode, outputDecimals, outputMint,
    outputSymbol, owner, request, rpcUrl, signer, swapBuildUrl]);

  const result = resolved?.request === request ? resolved.result
    : canPrepare && resolved?.intent === intent && 'plan' in resolved.result
      ? { kind: 'refreshing' as const, plan: resolved.result.plan }
      : null;
  const displayedPlan = result !== null && 'plan' in result ? result.plan : null;
  const plan = canPrepare && result?.kind === 'ready' && result.plan.expiresAtMs > Date.now() ? result.plan : null;
  return {
    plan,
    displayedPlan,
    error: result !== null && 'error' in result ? result.error : null,
    retrying: result?.kind === 'retrying',
    pending: canPrepare && plan === null && result?.kind !== 'error',
    refresh,
  };
}

function shouldRetryPreparation(error: unknown, code: string, failures: number): boolean {
  if (error instanceof GatewayError) {
    return error.status === 429 || (error.status >= 500 && code !== 'swap_unavailable') ||
      ['network_error', 'request_timeout', 'swap_route_unavailable'].includes(code);
  }
  // Discard rejected route data and fetch a new plan. Every retry goes through the same checks.
  if (error instanceof StablecoinSwapInstructionValidationError || error instanceof StablecoinSwapLookupTableError) return true;
  if (error instanceof StablecoinSwapError) {
    return ['quote_stale', SWAP_PRICE_MOVED, 'swap_route_unavailable', 'plan_invalid', 'fee_invalid', 'simulation_failed'].includes(code);
  }
  if (error instanceof SolanaRpcError) {
    if (['auth_expired', 'unauthorized', 'session_expired', 'rpc_-32602'].includes(code)) return false;
    if (['network_error', 'rate_limited', 'request_timeout', 'rpc_unavailable', 'rpc_invalid', 'rpc_-32005'].includes(code)) return true;
  }
  return failures <= QUIET_RETRIES;
}

function preparationErrorCode(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' &&
      /^[a-z][a-z0-9_-]{1,47}$/u.test(error.code)) return error.code;
  return 'unknown';
}
