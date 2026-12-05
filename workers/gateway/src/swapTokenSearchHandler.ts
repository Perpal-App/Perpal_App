import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';

export async function handleSwapTokenSearchRequest({ config, payload, traceId }: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly payload: unknown;
  readonly traceId: string;
}) {
  const query = typeof payload === 'object' && payload !== null && 'query' in payload && typeof payload.query === 'string'
    ? payload.query.trim() : '';
  if (!/^[\p{L}\p{N} ._$+-]{2,64}$/u.test(query)) {
    return { response: errorResponse(400, 'swap_search_invalid', 'Enter a token name or mint.', traceId), outcome: 'rejected' } as const;
  }
  const url = new URL('/tokens/v2/search', config.origin);
  url.searchParams.set('query', query);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4_000);
  try {
    const upstream = await fetch(url, {
      headers: { 'x-api-key': config.apiKey }, redirect: 'manual', signal: controller.signal,
    });
    const body = upstream.ok ? await readJsonBody(upstream, 96 * 1024) : null;
    if (body?.ok && Array.isArray(body.payload)) {
      const tokens = body.payload.slice(0, 20).flatMap((value: unknown) => {
        if (value === null || typeof value !== 'object') return [];
        const { id, symbol, name, icon, decimals } = value as Record<string, unknown>;
        if (!isSwapMint(id) || typeof symbol !== 'string' || symbol.trim() === '' ||
          typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return [];
        return [{ mint: id, symbol: symbol.trim().slice(0, 16), name: typeof name === 'string' ? name.trim().slice(0, 64) : undefined,
          decimals, imageUrl: typeof icon === 'string' && icon.startsWith('https://') && icon.length < 512 ? icon : null }];
      });
      return { response: new Response(JSON.stringify(tokens), { headers: JSON_HEADERS }), outcome: 'ok' } as const;
    }
  } catch {
    // The app can still select assets already in its wallet.
  } finally {
    clearTimeout(timeout);
  }
  return { response: errorResponse(502, 'swap_search_unavailable', 'Token search is unavailable.', traceId), outcome: 'error' } as const;
}
