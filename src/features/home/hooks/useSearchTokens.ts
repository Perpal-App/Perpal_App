import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchSwapTokenContext, searchSwapTokens } from '@/integrations/solana/swapTokenCatalog';
import type { TrendingSwapToken } from '@/integrations/solana/swapTokenCatalogProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

type SearchToken = SwapToken | TrendingSwapToken;
type SearchResponse = {
  readonly origin: string;
  readonly request: string;
  readonly signer: GatewayRequestSigner | null;
  readonly tokens: readonly SearchToken[];
  readonly failed: boolean;
};
type SearchCache = {
  readonly origin: string | null;
  readonly signer: GatewayRequestSigner | null;
  readonly matches: Map<string, { readonly response: SearchResponse; readonly expiresAt: number }>;
};
const EMPTY_TOKENS: readonly SearchToken[] = [];
const CACHE_LIMIT = 16;
const CACHE_TTL_MS = 30_000;

export function useSearchTokens(
  origin: string | null, query: string, mint: string | null, signer: GatewayRequestSigner | null,
) {
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const cache = useRef<SearchCache>({ origin, signer, matches: new Map() });
  const request = mint ?? query;
  const enabled = origin !== null && (mint !== null ||
    (signer !== null && /^[\p{L}\p{N} ._$+-]{2,64}$/u.test(query)));
  useFocusEffect(useCallback(() => {
    if (cache.current.origin !== origin || cache.current.signer !== signer) {
      cache.current = { origin, signer, matches: new Map() };
    }
    if (!enabled || origin === null) return;
    const matches = cache.current.matches;
    const cached = matches.get(request);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      setResponse(cached.response);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const accept = (tokens: readonly SearchToken[], failed = false) => {
      if (signal.aborted) return;
      const response = { origin, request, signer, tokens, failed };
      if (!failed) {
        matches.delete(request);
        const oldest = matches.keys().next();
        if (matches.size >= CACHE_LIMIT && !oldest.done) matches.delete(oldest.value);
        matches.set(request, { response, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      setResponse(response);
    };
    const lookup = async () => {
      try {
        if (mint === null && signer !== null) {
          accept(await searchSwapTokens(origin, request, signer, signal));
        } else if (mint !== null) {
          // Either source can identify the exact mint. Never substitute a ticker match.
          const lookups = [fetchSwapTokenContext(origin, mint, signal)];
          const jupiter = signer === null ? [] : [
            searchSwapTokens(origin, mint, signer, signal).then((rows) => {
              const token = rows.find((row) => row.mint === mint);
              if (token === undefined) throw new Error('Token mint not indexed by Jupiter.');
              return token;
            }),
          ];
          accept([await Promise.any([...lookups, ...jupiter])]);
        }
      } catch {
        accept(EMPTY_TOKENS, true);
      } finally {
        if (mint !== null) controller.abort();
      }
    };
    const timer = mint === null ? setTimeout(() => void lookup(), 220) : undefined;
    if (mint !== null) void lookup();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, mint, origin, request, signer]));

  const current = enabled && response?.origin === origin && response.request === request && response.signer === signer
    ? response : null;
  return { tokens: current?.tokens ?? EMPTY_TOKENS, pending: enabled && current === null, failed: current?.failed === true };
}
