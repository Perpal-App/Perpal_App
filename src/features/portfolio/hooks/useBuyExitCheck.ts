import { useEffect, useState } from 'react';

import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import {
  isPositiveU64String,
  SWAP_EXIT_QUOTE_OPERATION,
  SWAP_EXIT_QUOTE_PATH,
  SWAP_EXIT_QUOTE_TTL_MS,
  type SwapExitQuote,
} from '@/integrations/solana/swapExitQuoteProtocol';
import type { WalletStablecoinSwapPlan } from '@/integrations/solana/walletStablecoinSwap';

type ReadState<T> = 'loading' | 'unavailable' | T;
type ExitState = ReadState<bigint> | 'expired';

export function useBuyExitCheck(
  origin: string | null,
  plan: WalletStablecoinSwapPlan | null,
  signer: GatewayRequestSigner | null,
) {
  const [history, setHistory] = useState<{ origin: string; result: ReadState<GoalHistory> } | null>(null);
  const [exit, setExit] = useState<{ plan: WalletStablecoinSwapPlan; result: ExitState } | null>(null);
  const enabled = plan !== null;

  useEffect(() => {
    if (!enabled || origin === null) return undefined;
    const controller = new AbortController();
    void fetchGoalHistory(origin, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setHistory({ origin, result });
      },
      () => {
        if (!controller.signal.aborted) setHistory({ origin, result: 'unavailable' });
      },
    );
    return () => controller.abort();
  }, [enabled, origin]);

  useEffect(() => {
    if (plan === null || origin === null || signer === null) return undefined;
    const controller = new AbortController();
    const inputLamports = plan.swap.minimumOutputBaseUnits.toString();
    const url = new URL(SWAP_EXIT_QUOTE_PATH, origin).toString();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    async function load(activePlan: WalletStablecoinSwapPlan, activeSigner: GatewayRequestSigner) {
      const nowMs = Date.now();
      if (nowMs >= activePlan.expiresAtMs || attempts === 3) {
        setExit({ plan: activePlan, result: 'expired' });
        return;
      }
      attempts += 1;
      setExit({ plan: activePlan, result: 'loading' });
      try {
        const quote = await postSignedGatewayRequest<SwapExitQuote | null>({
          body: { inputLamports },
          cluster: 'mainnet',
          operation: SWAP_EXIT_QUOTE_OPERATION,
          signal: controller.signal,
          signer: activeSigner,
          timeoutMs: 6_000,
          url,
        });
        if (controller.signal.aborted) return;
        const receivedAtMs = Date.now();
        if (
          quote?.inputLamports !== inputLamports || !isPositiveU64String(quote.outputUsdcBaseUnits) ||
          !Number.isSafeInteger(quote.expiresAtMs) || quote.expiresAtMs <= receivedAtMs ||
          quote.expiresAtMs > nowMs + SWAP_EXIT_QUOTE_TTL_MS + 5_000
        ) throw new Error('Invalid exit estimate.');
        const expiresAtMs = Math.min(activePlan.expiresAtMs, quote.expiresAtMs);
        if (expiresAtMs <= receivedAtMs) {
          setExit({ plan: activePlan, result: 'expired' });
          return;
        }
        setExit({ plan: activePlan, result: BigInt(quote.outputUsdcBaseUnits) });
        timer = setTimeout(() => void load(activePlan, activeSigner), expiresAtMs - receivedAtMs);
      } catch {
        if (!controller.signal.aborted) setExit({ plan: activePlan, result: 'unavailable' });
      }
    }

    void load(plan, signer);
    return () => {
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [origin, plan, signer]);

  return {
    history: history !== null && history.origin === origin ? history.result : 'loading',
    exit: exit !== null && exit.plan === plan ? exit.result : signer === null ? 'unavailable' : 'loading',
  } as const;
}
