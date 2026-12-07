import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchSwapTokenContext, searchSwapTokens } from '@/integrations/solana/swapTokenCatalog';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

export function useSearchTokens(
  origin: string | null, query: string, mint: string | null, signer: GatewayRequestSigner | null,
) {
  const [response, setResponse] = useState<{
    readonly request: string;
    readonly signer: GatewayRequestSigner | null;
    readonly tokens: readonly SwapToken[];
    readonly failed: boolean;
  } | null>(null);
  const request = mint ?? query;
  const enabled = origin !== null && (mint !== null ||
    (signer !== null && /^[\p{L}\p{N} ._$+-]{2,64}$/u.test(query)));
  useFocusEffect(useCallback(() => {
    if (!enabled || origin === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const accept = (tokens: readonly SwapToken[], failed = false) => {
      if (!signal.aborted) setResponse({ request, signer, tokens, failed });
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
        accept([], true);
      } finally {
        if (mint !== null) controller.abort();
      }
    };
    const timer = mint === null ? setTimeout(() => void lookup(), 220) : undefined;
    if (mint !== null) void lookup();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, mint, origin, request, signer]));

  const current = enabled && response?.request === request && response.signer === signer ? response : null;
  return { tokens: current?.tokens ?? [], pending: enabled && current === null, failed: current?.failed === true };
}
