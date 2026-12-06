import { useEffect, useState } from 'react';

import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import { fetchSwapTokenContext } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';

const REFRESH_MS = 60_000;

export function useSwapTokenContext(origin: string | null, mint: string) {
  const key = `${origin}:${mint}`;
  const [market, setMarket] = useState<{ readonly key: string; readonly value: SwapTokenMarketContext } | null>(null);
  useEffect(() => {
    if (origin === null || mint === '') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const value = await fetchSwapTokenContext(origin, mint, controller.signal);
        if (!controller.signal.aborted) setMarket({ key, value });
      } catch {
        if (!controller.signal.aborted) setMarket((last) => last?.key === key ? null : last);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), REFRESH_MS);
      }
    };
    void refresh();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, mint, origin]);

  return market?.key === key ? market.value : null;
}

export function useSwapTokenHistory(origin: string | null, mint: string, solMint: string) {
  const key = `${origin}:${mint}`;
  const [history, setHistory] = useState<{ readonly key: string; readonly value: GoalHistory } | null>(null);

  useEffect(() => {
    if (origin === null || mint === '') return;
    const controller = new AbortController();
    void fetchGoalHistory(origin, controller.signal, mint === solMint ? undefined : mint).then(
      (value) => { if (!controller.signal.aborted) setHistory({ key, value }); },
      () => { if (!controller.signal.aborted) setHistory((last) => last?.key === key ? null : last); },
    );
    return () => controller.abort();
  }, [key, mint, origin, solMint]);

  return history?.key === key ? history.value : null;
}
