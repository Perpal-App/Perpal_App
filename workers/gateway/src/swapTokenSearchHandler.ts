import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';
import { parseJupiterSwapTokens } from './swapTokenMetadata';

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
      const tokens = parseJupiterSwapTokens(body.payload, 20);
      return { response: new Response(JSON.stringify(tokens), { headers: JSON_HEADERS }), outcome: 'ok' } as const;
    }
  } catch {
    // The app can still select assets already in its wallet.
  } finally {
    clearTimeout(timeout);
  }
  return { response: errorResponse(502, 'swap_search_unavailable', 'Token search is unavailable.', traceId), outcome: 'error' } as const;
}
