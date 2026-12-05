import { useEffect, useState } from 'react';

import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { fetchTrendingSwapPage } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapSource } from '@/integrations/solana/swapTokenCatalogProtocol';

type Feed = {
  readonly origin: string;
  readonly tokens: readonly SwapToken[];
  readonly loadedPage: number;
  readonly nextPage: number | null;
  readonly error: boolean;
  readonly loading: boolean;
};

const NO_TOKENS: readonly SwapToken[] = [];

export function useTrendingSwapFeed(origin: string | null, source: TrendingSwapSource, active: boolean) {
  const [request, setRequest] = useState({ page: 1 });
  const [feed, setFeed] = useState<Feed | null>(null);
  const current = feed !== null && feed.origin === origin ? feed : null;

  useEffect(() => {
    if (!active || origin === null) return;
    const controller = new AbortController();
    const { page } = request;
    const empty = { origin, tokens: NO_TOKENS, loadedPage: 0, nextPage: null, error: false, loading: true };
    setFeed((previous) => previous?.origin === origin ? { ...previous, loading: true, error: false } : empty);

    void fetchTrendingSwapPage(origin, source, page, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setFeed((previous) => {
        if (previous === null || previous.origin !== origin) return previous;
        const tokens = page === 1 ? result.tokens : mergeTokens(previous.tokens, result.tokens);
        return { origin, tokens, loadedPage: page, nextPage: result.nextPage, error: false, loading: false };
      });
    }).catch(() => {
      if (!controller.signal.aborted) setFeed((previous) => previous?.origin === origin
        ? { ...previous, loading: false, error: true } : previous);
    });
    return () => controller.abort();
  }, [active, origin, request, source]);

  const nextPage = current?.nextPage ?? null;
  return {
    tokens: current?.tokens ?? NO_TOKENS,
    loading: origin !== null && (current === null || current.loading),
    failed: current?.error === true,
    hasMore: nextPage !== null,
    loadMore: () => { if (nextPage !== null && !current?.loading) setRequest({ page: nextPage }); },
    retry: () => setRequest({ page: current?.loadedPage === 0 ? 1 : request.page }),
  };
}

function mergeTokens(previous: readonly SwapToken[], added: readonly SwapToken[]): readonly SwapToken[] {
  const byMint = new Map(previous.map((token) => [token.mint, token]));
  for (const token of added) byMint.set(token.mint, token);
  return Array.from(byMint.values());
}
