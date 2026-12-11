import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';
import { jupiterRateLimitResponse, observeJupiterRateLimit } from './jupiterRateLimit';
import { parseJupiterSwapTokens } from './swapTokenMetadata';

import { PublicReadCache } from './publicReadCache';

const tokenSearchReads = new PublicReadCache<ReturnType<typeof parseJupiterSwapTokens> | 'limited'>(5_000,
  (value) => value !== 'limited');

export async function handleSwapTokenSearchRequest({ config, payload, signal, traceId }: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly payload: unknown;
  readonly signal: AbortSignal;
  readonly traceId: string;
}) {
  const query = typeof payload === 'object' && payload !== null && 'query' in payload && typeof payload.query === 'string'
    ? payload.query.trim() : '';
  if (!/^[\p{L}\p{N} ._$+-]{2,64}$/u.test(query)) {
    return { response: errorResponse(400, 'swap_search_invalid', 'Enter a token name or mint.', traceId), outcome: 'rejected' } as const;
  }
  const url = new URL('/tokens/v2/search', config.origin);
  url.searchParams.set('query', query);
  try {
    const tokens = await tokenSearchReads.get(url.toString(), async (caller) => {
      if (jupiterRateLimitResponse(url.origin, traceId) !== null) return 'limited';
      const upstreamSignal = AbortSignal.any([caller, AbortSignal.timeout(4_000)]);
      const upstream = await fetch(url, {
        headers: { 'x-api-key': config.apiKey }, redirect: 'manual', signal: upstreamSignal,
      });
      observeJupiterRateLimit(url.origin, upstream);
      if (upstream.status === 429) return 'limited';
      const body = upstream.ok ? await readJsonBody(upstream, 96 * 1024) : null;
      if (!body?.ok || !Array.isArray(body.payload)) throw new Error('Token search returned invalid data.');
      return parseJupiterSwapTokens(body.payload, 20);
    }, signal);
    if (tokens === 'limited') return {
      response: jupiterRateLimitResponse(url.origin, traceId) ??
        errorResponse(429, 'rate_limited', 'Token search is temporarily limited.', traceId),
      outcome: 'rejected',
    } as const;
    return { response: new Response(JSON.stringify(tokens), { headers: JSON_HEADERS }), outcome: 'ok' } as const;
  } catch {
    // The app can still select assets already in its wallet.
  }
  return { response: errorResponse(502, 'swap_search_unavailable', 'Token search is unavailable.', traceId), outcome: 'error' } as const;
}
