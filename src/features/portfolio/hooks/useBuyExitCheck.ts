import { NATIVE_MINT } from '@solana/spl-token';
import { useEffect, useState } from 'react';

import { useWalletSwapQuote } from '@/features/portfolio/hooks/useWalletSwapQuote';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';

export function useBuyExitCheck(input: {
  readonly origin: string | null;
  readonly enabled: boolean;
  readonly fromMint: string;
  readonly toMint: string;
  readonly receiveAmount: bigint | null;
  readonly signer: GatewayRequestSigner | null;
}) {
  const { origin, enabled, fromMint, toMint, receiveAmount, signer } = input;
  const [history, setHistory] = useState<{ key: string; result: GoalHistory | 'unavailable' } | null>(null);
  const key = `${origin}:${toMint}`;
  const exit = useWalletSwapQuote(origin, toMint, fromMint, enabled ? receiveAmount : null, signer);

  useEffect(() => {
    if (!enabled || origin === null) return;
    const controller = new AbortController();
    void fetchGoalHistory(origin, controller.signal, toMint === NATIVE_MINT.toBase58() ? undefined : toMint).then(
      (result) => { if (!controller.signal.aborted) setHistory({ key, result }); },
      () => { if (!controller.signal.aborted) setHistory({ key, result: 'unavailable' }); },
    );
    return () => controller.abort();
  }, [enabled, key, origin, toMint]);

  return { history: history?.key === key ? history.result : 'loading' as const, exit };
}
