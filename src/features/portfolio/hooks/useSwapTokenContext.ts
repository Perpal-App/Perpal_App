import { NATIVE_MINT } from '@solana/spl-token';
import { useEffect, useState } from 'react';

import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import { fetchSwapTokenContext } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';

type Data<T> = { readonly key: string; readonly value: T | 'unavailable' };

export function useSwapTokenContext(origin: string | null, mint: string) {
  const key = `${origin}:${mint}`;
  const [market, setMarket] = useState<Data<SwapTokenMarketContext> | null>(null);
  const [history, setHistory] = useState<Data<GoalHistory> | null>(null);
  useEffect(() => {
    if (origin === null || mint === '') return;
    const controller = new AbortController();
    const signal = controller.signal;
    void fetchSwapTokenContext(origin, mint, signal).then(
      (value) => { if (!signal.aborted) setMarket({ key, value }); },
      () => { if (!signal.aborted) setMarket({ key, value: 'unavailable' }); },
    );
    void fetchGoalHistory(origin, signal, mint === NATIVE_MINT.toBase58() ? undefined : mint).then(
      (value) => { if (!signal.aborted) setHistory({ key, value }); },
      () => { if (!signal.aborted) setHistory({ key, value: 'unavailable' }); },
    );
    return () => controller.abort();
  }, [key, mint, origin]);

  return {
    market: market?.key === key ? market.value : origin === null ? 'unavailable' : 'loading',
    history: history?.key === key ? history.value : origin === null ? 'unavailable' : 'loading',
  } as const;
}
