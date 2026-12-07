import {
  isPositiveU64String,
  isSwapMint,
  SWAP_EXIT_QUOTE_TTL_MS,
  type WalletSwapQuote,
} from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';

const UPSTREAM_TIMEOUT_MS = 4_000;
const MAX_QUOTE_BYTES = 64 * 1024;
const QUOTE_REUSE_MS = 1_000;
const MAX_CACHED_QUOTES = 128;
const recentQuotes = new Map<string, { readonly quote: WalletSwapQuote; readonly reuseUntilMs: number }>();

export async function handleSwapQuoteRequest(input: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly exitEstimate: boolean;
  readonly payload: unknown;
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
  url.search = new URLSearchParams({ amount: inputBaseUnits, inputMint, outputMint }).toString();
  const cacheKey = url.toString();
  const started = performance.now();
  const requestedAtMs = Date.now();
  const cached = recentQuotes.get(cacheKey);
  if (cached !== undefined && requestedAtMs < cached.reuseUntilMs) {
    return { response: quoteResponse(cached.quote), outcome: 'ok' };
  }
  recentQuotes.delete(cacheKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'x-api-key': input.config.apiKey },
      redirect: 'manual',
      signal: controller.signal,
    });
    const body = response.ok ? await readJsonBody(response, MAX_QUOTE_BYTES) : null;
    const quote = body?.ok
      ? parseSwapOrderQuote(body.payload, { from, inputBaseUnits, inputMint, outputMint }, requestedAtMs)
      : null;
    const receivedAtMs = Date.now();
    if (quote !== null && quote.expiresAtMs > receivedAtMs) {
      const reuseUntilMs = Math.min(quote.expiresAtMs - 500, requestedAtMs + QUOTE_REUSE_MS);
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
        upstreamMs: performance.now() - started,
      };
    }
    console.warn('[Swap quote]', { traceId: input.traceId, status: response.status });
  } catch (cause) {
    console.warn('[Swap quote]', { traceId: input.traceId, code: cause instanceof Error ? cause.name : 'unknown' });
  } finally {
    clearTimeout(timeout);
  }
  return {
    response: errorResponse(502, input.exitEstimate ? 'swap_exit_quote_unavailable' : 'swap_quote_unavailable',
      input.exitEstimate ? 'Exit estimate is unavailable.' : 'Swap quote is unavailable.', input.traceId),
    outcome: 'error',
    upstreamMs: performance.now() - started,
  };

  function quoteResponse(quote: WalletSwapQuote): Response {
    const { outputBaseUnits, expiresAtMs } = quote;
    const result = input.exitEstimate
      ? { inputLamports: inputBaseUnits, outputUsdcBaseUnits: outputBaseUnits, expiresAtMs }
      : pair === null ? { ...quote, from } : { ...pair, outputBaseUnits, expiresAtMs };
    return new Response(JSON.stringify(result), { headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } });
  }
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
