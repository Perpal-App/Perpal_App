import {
  isPositiveU64String,
  SWAP_EXIT_QUOTE_TTL_MS,
  type SwapExitQuote,
} from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';

const UPSTREAM_TIMEOUT_MS = 4_000;
const MAX_QUOTE_BYTES = 64 * 1024;

export async function handleSwapExitQuoteRequest(input: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly payload: unknown;
  readonly traceId: string;
}): Promise<{
  readonly response: Response;
  readonly outcome: 'ok' | 'error' | 'rejected';
  readonly upstreamMs?: number;
}> {
  const payload = input.payload;
  const amount = typeof payload === 'object' && payload !== null &&
    Object.keys(payload).length === 1 && 'inputLamports' in payload ? payload.inputLamports : null;
  if (!isPositiveU64String(amount)) {
    return {
      response: errorResponse(400, 'swap_exit_amount_invalid', 'Enter a valid SOL amount.', input.traceId),
      outcome: 'rejected',
    };
  }

  const { SOL, USDC } = input.config.swapAssetMints;
  const url = new URL('/swap/v2/order', input.config.origin);
  url.search = new URLSearchParams({ amount, inputMint: SOL, outputMint: USDC }).toString();
  const started = performance.now();
  const requestedAtMs = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'x-api-key': input.config.apiKey },
      redirect: 'manual',
      signal: controller.signal,
    });
    const body = response.ok ? await readJsonBody(response, MAX_QUOTE_BYTES) : null;
    const quote = body?.ok ? parseSwapExitQuote(body.payload, SOL, USDC, amount, requestedAtMs) : null;
    if (quote !== null && quote.expiresAtMs > Date.now()) {
      return {
        response: new Response(JSON.stringify(quote), { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } }),
        outcome: 'ok',
        upstreamMs: performance.now() - started,
      };
    }
    console.warn('[Swap exit quote]', { traceId: input.traceId, status: response.status });
  } catch (cause) {
    console.warn('[Swap exit quote]', { traceId: input.traceId, code: cause instanceof Error ? cause.name : 'unknown' });
  } finally {
    clearTimeout(timeout);
  }
  return {
    response: errorResponse(502, 'swap_exit_quote_unavailable', 'Exit estimate is unavailable.', input.traceId),
    outcome: 'error',
    upstreamMs: performance.now() - started,
  };
}

export function parseSwapExitQuote(
  payload: unknown,
  solMint: string,
  usdcMint: string,
  inputLamports: string,
  requestedAtMs: number,
): SwapExitQuote | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const quote = payload as Record<string, unknown>;
  if (
    quote.inputMint !== solMint || quote.outputMint !== usdcMint || quote.inAmount !== inputLamports ||
    quote.swapMode !== 'ExactIn' || !isPositiveU64String(quote.outAmount) ||
    !Array.isArray(quote.routePlan) || quote.routePlan.length === 0
  ) return null;
  const localExpiry = requestedAtMs + SWAP_EXIT_QUOTE_TTL_MS;
  const expiresAtMs = typeof quote.expireAt === 'string' && quote.expireAt !== ''
    ? Math.min(localExpiry, Date.parse(quote.expireAt)) : localExpiry;
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= requestedAtMs) return null;
  return { inputLamports, outputUsdcBaseUnits: quote.outAmount, expiresAtMs };
}
