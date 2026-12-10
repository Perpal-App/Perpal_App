import {
  isPositiveU64String,
  isSwapMint,
  SWAP_EXIT_QUOTE_TTL_MS,
  type WalletSwapQuote,
} from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';
import { isJupiterNoRoute } from './jupiterNoRoute';
import { jupiterRateLimitResponse, observeJupiterRateLimit } from './jupiterRateLimit';

import { PublicReadCache } from './publicReadCache';

const quoteReads = new PublicReadCache<{
  readonly ok: boolean; readonly status: number; readonly observedAtMs: number;
  readonly body: Awaited<ReturnType<typeof readJsonBody>> | null;
}>();

const UPSTREAM_TIMEOUT_MS = 4_000;
const MAX_QUOTE_BYTES = 64 * 1024;
// Public indicative quotes only. A return to the same pair and amount can reuse them within Jupiter's expiry.
const QUOTE_REUSE_MS = 3_000;
const MAX_CACHED_QUOTES = 128;
const recentQuotes = new Map<string, { readonly quote: WalletSwapQuote; readonly reuseUntilMs: number }>();

export async function handleSwapQuoteRequest(input: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly exitEstimate: boolean;
  readonly payload: unknown;
  readonly quoteClockOffsetMs?: number;
  readonly signal?: AbortSignal;
  readonly traceId: string;
}): Promise<{
  readonly response: Response;
  readonly outcome: 'ok' | 'error' | 'rejected';
  readonly upstreamMs?: number;
}> {
  const pair = !input.exitEstimate ? parsePairRequest(input.payload) : null;
  const parsed = pair === null ? parseQuoteRequest(input.payload, input.exitEstimate) : null;
  if (parsed === null && pair === null) {
    return {
      response: errorResponse(400, input.exitEstimate ? 'swap_exit_amount_invalid' : 'swap_quote_invalid',
        input.exitEstimate ? 'Enter a valid SOL amount.' : 'Enter a valid swap amount and token.', input.traceId),
      outcome: 'rejected',
    };
  }

  const from = parsed?.from ?? 'USDC';
  const inputBaseUnits = pair?.inputBaseUnits ?? parsed!.inputBaseUnits;
  const inputMint = pair?.inputMint ?? input.config.swapAssetMints[from];
  const outputMint = pair?.outputMint ?? input.config.swapAssetMints[from === 'SOL' ? 'USDC' : 'SOL'];
  const url = new URL('/swap/v2/order', input.config.origin);
  // The executable /build path uses Metis. A quote from another router could give an unachievable preview.
  url.search = new URLSearchParams({ amount: inputBaseUnits, inputMint, outputMint,
    excludeRouters: 'jupiterz,dflow,okx' }).toString();
  const cacheKey = url.toString();
  let upstreamStarted = performance.now();
  const requestedAtMs = Date.now();
  const cached = recentQuotes.get(cacheKey);
  const limited = jupiterRateLimitResponse(url.origin, input.traceId);
  const stillFresh = cached !== undefined && cached.quote.expiresAtMs > requestedAtMs + 500;
  if (stillFresh && (requestedAtMs < cached.reuseUntilMs || limited !== null)) {
    return { response: quoteResponse(cached.quote), outcome: 'ok' };
  }
  if (limited !== null) return { response: limited, outcome: 'rejected' };
  if (!stillFresh) recentQuotes.delete(cacheKey);

  const deadline = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const signal = input.signal === undefined ? deadline : AbortSignal.any([deadline, input.signal]);
  try {
    signal.throwIfAborted();
    upstreamStarted = performance.now();
    const { ok, status, observedAtMs, body } = await quoteReads.get(cacheKey, async (caller) => {
      const observedAtMs = Date.now();
      const response = await fetch(url, {
        headers: { accept: 'application/json', 'x-api-key': input.config.apiKey }, redirect: 'manual', signal: caller,
      });
      observeJupiterRateLimit(url.origin, response);
      const body = response.ok || response.status === 400 ? await readJsonBody(response, MAX_QUOTE_BYTES) : null;
      if (body === null) void response.body?.cancel().catch(() => undefined);
      return { ok: response.ok, status: response.status, observedAtMs, body };
    }, signal);
    if (status === 429) {
      if (cached !== undefined && cached.quote.expiresAtMs > Date.now() + 500) {
        return { response: quoteResponse(cached.quote), outcome: 'ok', upstreamMs: performance.now() - upstreamStarted };
      }
      return {
        response: jupiterRateLimitResponse(url.origin, input.traceId) ??
          errorResponse(429, 'rate_limited', 'Jupiter is busy. Retrying shortly.', input.traceId),
        outcome: 'error',
        upstreamMs: performance.now() - upstreamStarted,
      };
    }
    const quote = ok && body?.ok
      ? parseSwapOrderQuote(body.payload, { from, inputBaseUnits, inputMint, outputMint }, observedAtMs)
      : null;
    const receivedAtMs = Date.now();
    if (quote !== null && quote.expiresAtMs > receivedAtMs) {
      const reuseUntilMs = Math.min(quote.expiresAtMs - 500, observedAtMs + QUOTE_REUSE_MS);
      if (reuseUntilMs > receivedAtMs) {
        if (recentQuotes.size >= MAX_CACHED_QUOTES) {
          const oldest = recentQuotes.keys().next().value;
          if (oldest !== undefined) recentQuotes.delete(oldest);
        }
        recentQuotes.set(cacheKey, { quote, reuseUntilMs });
      }
      return {
        response: quoteResponse(quote),
        outcome: 'ok',
        upstreamMs: performance.now() - upstreamStarted,
      };
    }
    if (body?.ok && (isJupiterNoRoute(body.payload) ||
      (ok && hasNoOutput(body.payload, { inputMint, outputMint, inputBaseUnits })))) {
      return {
        response: errorResponse(400, 'swap_route_unavailable', 'No route. Change amount.', input.traceId),
        outcome: 'rejected',
        upstreamMs: performance.now() - upstreamStarted,
      };
    }
    if (status === 400) {
      return {
        response: errorResponse(400, 'swap_quote_rejected', 'Try another amount or pair.', input.traceId),
        outcome: 'rejected',
        upstreamMs: performance.now() - upstreamStarted,
      };
    }
    console.warn('[Swap quote]', { traceId: input.traceId, status });
  } catch (cause) {
    if (input.signal?.aborted) {
      return {
        response: errorResponse(499, 'request_cancelled', 'Quote request cancelled.', input.traceId),
        outcome: 'rejected',
      };
    }
    console.warn('[Swap quote]', { traceId: input.traceId, code: cause instanceof Error ? cause.name : 'unknown' });
  }
  const timedOut = deadline.aborted;
  return {
    response: errorResponse(timedOut ? 504 : 502,
      timedOut ? 'swap_quote_timeout' : input.exitEstimate ? 'swap_exit_quote_unavailable' : 'swap_quote_unavailable',
      timedOut ? 'Swap quote timed out.' : input.exitEstimate ? 'Exit estimate is unavailable.' : 'Swap quote is unavailable.',
      input.traceId),
    outcome: 'error',
    upstreamMs: performance.now() - upstreamStarted,
  };

  function quoteResponse(quote: WalletSwapQuote): Response {
    const { outputBaseUnits, expiresAtMs } = quote;
    const result = input.exitEstimate
      ? { inputLamports: inputBaseUnits, outputUsdcBaseUnits: outputBaseUnits, expiresAtMs }
      : pair === null ? { ...quote, from } : {
          ...pair,
          outputBaseUnits,
          // The signed client timestamp precedes receipt. Translating here keeps the
          // cached quote on the gateway clock and accounts conservatively for transit.
          expiresAtMs: expiresAtMs + (input.quoteClockOffsetMs ?? 0),
        };
    return new Response(JSON.stringify(result), { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } });
  }
}

function hasNoOutput(payload: unknown, request: { inputMint: string; outputMint: string; inputBaseUnits: string }) {
  if (typeof payload !== 'object' || payload === null) return false;
  const quote = payload as Record<string, unknown>;
  return quote.inputMint === request.inputMint && quote.outputMint === request.outputMint &&
    quote.inAmount === request.inputBaseUnits && quote.swapMode === 'ExactIn' &&
    (quote.outAmount === '0' || (Array.isArray(quote.routePlan) && quote.routePlan.length === 0));
}

function parsePairRequest(value: unknown) {
  if (value === null || typeof value !== 'object' || Object.keys(value).length !== 3) return null;
  const { inputMint, outputMint, inputBaseUnits } = value as Record<string, unknown>;
  return isSwapMint(inputMint) && isSwapMint(outputMint) && inputMint !== outputMint && isPositiveU64String(inputBaseUnits)
    ? { inputMint, outputMint, inputBaseUnits } : null;
}

function parseQuoteRequest(payload: unknown, exitEstimate: boolean): Pick<WalletSwapQuote, 'from' | 'inputBaseUnits'> | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  if (Object.keys(payload).length !== (exitEstimate ? 1 : 2)) return null;
  const record = payload as Record<string, unknown>;
  const from = exitEstimate ? 'SOL' : record.from;
  const inputBaseUnits = exitEstimate ? record.inputLamports : record.inputBaseUnits;
  return (from === 'SOL' || from === 'USDC') && isPositiveU64String(inputBaseUnits)
    ? { from, inputBaseUnits } : null;
}

export function parseSwapOrderQuote(
  payload: unknown,
  request: Pick<WalletSwapQuote, 'from' | 'inputBaseUnits'> & { inputMint: string; outputMint: string },
  requestedAtMs: number,
): WalletSwapQuote | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const quote = payload as Record<string, unknown>;
  if (
    quote.inputMint !== request.inputMint || quote.outputMint !== request.outputMint || quote.inAmount !== request.inputBaseUnits ||
    quote.swapMode !== 'ExactIn' || !isPositiveU64String(quote.outAmount) ||
    !Array.isArray(quote.routePlan) || quote.routePlan.length === 0
  ) return null;
  const localExpiry = requestedAtMs + SWAP_EXIT_QUOTE_TTL_MS;
  const expiresAtMs = typeof quote.expireAt === 'string' && quote.expireAt !== ''
    ? Math.min(localExpiry, Date.parse(quote.expireAt)) : localExpiry;
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= requestedAtMs) return null;
  return { from: request.from, inputBaseUnits: request.inputBaseUnits, outputBaseUnits: quote.outAmount, expiresAtMs };
}
