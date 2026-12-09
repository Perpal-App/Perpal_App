import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';
import { jupiterRateLimitResponse, observeJupiterRateLimit } from './jupiterRateLimit';
import { parseJupiterSwapTokens } from './swapTokenMetadata';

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
  const limited = jupiterRateLimitResponse(url.origin, traceId);
  if (limited !== null) return { response: limited, outcome: 'rejected' } as const;
  const upstreamSignal = AbortSignal.any([signal, AbortSignal.timeout(4_000)]);
  try {
    upstreamSignal.throwIfAborted();
    const upstream = await fetch(url, {
      headers: { 'x-api-key': config.apiKey }, redirect: 'manual', signal: upstreamSignal,
    });
    observeJupiterRateLimit(url.origin, upstream);
    if (upstream.status === 429) {
      return {
        response: jupiterRateLimitResponse(url.origin, traceId) ??
          errorResponse(429, 'rate_limited', 'Token search is temporarily limited.', traceId),
        outcome: 'rejected',
      } as const;
    }
    const body = upstream.ok ? await readJsonBody(upstream, 96 * 1024) : null;
    if (body?.ok && Array.isArray(body.payload)) {
      const tokens = parseJupiterSwapTokens(body.payload, 20);
      return { response: new Response(JSON.stringify(tokens), { headers: JSON_HEADERS }), outcome: 'ok' } as const;
    }
  } catch {
    // The app can still select assets already in its wallet.
  }
  return { response: errorResponse(502, 'swap_search_unavailable', 'Token search is unavailable.', traceId), outcome: 'error' } as const;
}
