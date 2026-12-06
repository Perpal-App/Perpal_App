import { useEffect, useState } from 'react';

import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import { fetchSwapTokenContext } from '@/integrations/solana/swapTokenCatalog';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';

const REFRESH_MS = 60_000;
/**
 * The last market context and history read per token, in memory for the session. When the swap's
 * sides flip, each side asks for the other's token; answering from here in that same render keeps the
 * rows built on them (the spot comparison, the history) on screen instead of blinking out for the
 * length of a request and shifting the card. The network refresh still runs behind it. Bounded by the
 * tokens a reader actually picks.
 */
const lastMarket = new Map<string, SwapTokenMarketContext>();
const lastHistory = new Map<string, GoalHistory>();

/**
 * A read and whether it is still on its way: `pending` is true from the request until its first answer
 * (data or a failure), so a row built on it can hold its place as a placeholder instead of arriving
 * late and growing the card.
 */
export type SwapTokenRead<T> = { readonly value: T | null; readonly pending: boolean };

export function useSwapTokenContext(origin: string | null, mint: string): SwapTokenRead<SwapTokenMarketContext> {
  const key = `${origin}:${mint}`;
  // `value: null` for this key is an answered failure: the cached read, if any, still shows.
  const [market, setMarket] = useState<{ readonly key: string; readonly value: SwapTokenMarketContext | null } | null>(null);
  useEffect(() => {
    if (origin === null || mint === '') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const value = await fetchSwapTokenContext(origin, mint, controller.signal);
        if (!controller.signal.aborted) {
          lastMarket.set(key, value);
          setMarket({ key, value });
        }
      } catch {
        if (!controller.signal.aborted) setMarket({ key, value: null });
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

  const answered = market?.key === key;
  return {
    value: (answered ? market.value : null) ?? lastMarket.get(key) ?? null,
    pending: !answered && !lastMarket.has(key) && origin !== null && mint !== '',
  };
}

export function useSwapTokenHistory(origin: string | null, mint: string, solMint: string): SwapTokenRead<GoalHistory> {
  const key = `${origin}:${mint}`;
  const [history, setHistory] = useState<{ readonly key: string; readonly value: GoalHistory | null } | null>(null);

  useEffect(() => {
    if (origin === null || mint === '') return;
    const controller = new AbortController();
    void fetchGoalHistory(origin, controller.signal, mint === solMint ? undefined : mint).then(
      (value) => {
        if (controller.signal.aborted) return;
        lastHistory.set(key, value);
        setHistory({ key, value });
      },
      () => { if (!controller.signal.aborted) setHistory({ key, value: null }); },
    );
    return () => controller.abort();
  }, [key, mint, origin, solMint]);

  const answered = history?.key === key;
  return {
    value: (answered ? history.value : null) ?? lastHistory.get(key) ?? null,
    pending: !answered && !lastHistory.has(key) && origin !== null && mint !== '',
  };
}
