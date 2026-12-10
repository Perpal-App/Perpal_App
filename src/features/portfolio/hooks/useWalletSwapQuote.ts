import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { GatewayError, postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { recordClientTelemetry } from '@/integrations/observability/clientTelemetry';
import {
  isPositiveU64String,
  SWAP_EXIT_QUOTE_TTL_MS,
  WALLET_SWAP_QUOTE_OPERATION,
  WALLET_SWAP_QUOTE_PATH,
  type WalletSwapPairQuote,
} from '@/integrations/solana/swapExitQuoteProtocol';

/**
 * How long past its expiry a quote stays on screen while its refresh is in flight. The refresh starts
 * at expiry, so without this every refresh blanked the figure for the length of a request, and the rows
 * built on it vanished and came back: the jitter. Display only; signing always re-prepares its plan.
 */
const REFRESH_GRACE_MS = 8_000;
const EXPIRY_MARGIN_MS = 250;
const RETRY_BASE_MS = 400;
const RETRY_MAX_MS = 15_000;
const RATE_LIMIT_RETRY_MS = 2_000;
const MAX_RECENT_PREVIEWS = 12;
const INPUT_SETTLE_MS = 120;
/** Consecutive failures before the quote is reported unavailable (it keeps retrying behind that). */
const FAILURES_BEFORE_UNAVAILABLE = 3;
type QuoteProblem = 'no_route' | 'rejected' | 'rate_limited' | 'timeout' | 'connection' | 'clock' | 'invalid' | 'unavailable';
type QuoteState = WalletSwapPairQuote | 'loading' | QuoteProblem;
type Request = { readonly key: string };
type Held = { readonly request: Request; readonly state: QuoteState };
type WalletSwapQuoteValue = bigint | 'loading' | QuoteProblem | null;

const quoteProblemMessage: Record<QuoteProblem, string> = {
  no_route: 'No route yet. Retrying.',
  rejected: 'Try another amount or pair.',
  rate_limited: 'Quotes busy. Retrying.',
  timeout: 'Quote timed out. Retrying.',
  connection: 'Connection failed. Retrying.',
  clock: 'Check device date and time.',
  invalid: 'Invalid quote. Retrying.',
  unavailable: 'Jupiter unavailable. Retrying.',
};

export function walletSwapQuoteError(quote: WalletSwapQuoteValue): string | null {
  return typeof quote === 'string' && quote !== 'loading' ? quoteProblemMessage[quote] : null;
}

export function useRecentWalletSwapQuotes() {
  return useState<ReadonlyMap<string, WalletSwapPairQuote>>(() => new Map());
}

/**
 * Indicative prices for wallet previews and swap-back estimates.
 *
 * Both directions share fresh estimates for the same pair and exact amount. A swap-back estimate
 * refreshes only while the prepared swap it follows is still valid.
 */
export function useWalletSwapQuote(
  [recent, setRecent]: ReturnType<typeof useRecentWalletSwapQuotes>,
  origin: string | null,
  inputMint: string,
  outputMint: string,
  amount: bigint | null,
  signer: GatewayRequestSigner | null,
  follow?: string | number | null,
): WalletSwapQuoteValue {
  const [quote, setQuote] = useState<Held | null>(null);
  const inputBaseUnits = amount?.toString() ?? '';
  const selfRefresh = follow === undefined;
  const key = `${origin}:${signer?.publicKey ?? ''}:${inputMint}:${outputMint}:${inputBaseUnits}`;
  const request = useMemo<Request>(() => ({ key }), [key, signer, follow]);
  const readRecent = useEffectEvent((requestKey: string) => recent.get(requestKey));

  useEffect(() => {
    if (origin === null || signer === null || inputMint === outputMint || !isPositiveU64String(inputBaseUnits) ||
      (typeof follow === 'number' && follow <= Date.now())) return undefined;
    const controller = new AbortController();
    const url = new URL(WALLET_SWAP_QUOTE_PATH, origin).toString();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    function scheduleRefresh(activeSigner: GatewayRequestSigner, expiresAtMs: number) {
      const refreshAtMs = expiresAtMs - EXPIRY_MARGIN_MS;
      if (typeof follow === 'number' && follow <= refreshAtMs) {
        timer = setTimeout(() => setQuote({ request, state: 'unavailable' }), Math.max(0, follow - Date.now()));
      } else {
        timer = setTimeout(() => void load(activeSigner), Math.max(0, refreshAtMs - Date.now()));
      }
    }

    async function load(activeSigner: GatewayRequestSigner) {
      const started = performance.now();
      // A refresh of the same request keeps the quote on screen until the new one lands.
      setQuote((current) => {
        if (current?.request !== request || typeof current.state === 'string' ||
          current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
        return { request, state: 'loading' };
      });
      try {
        const result = await postSignedGatewayRequest<WalletSwapPairQuote | null>({
          body: { inputMint, outputMint, inputBaseUnits },
          cluster: 'mainnet',
          operation: WALLET_SWAP_QUOTE_OPERATION,
          signal: controller.signal,
          signer: activeSigner,
          timeoutMs: 6_000,
          url,
        });
        if (controller.signal.aborted) return;
        const remainingMs = (result?.expiresAtMs ?? 0) - Date.now();
        if (
          result?.inputMint !== inputMint || result.outputMint !== outputMint || result.inputBaseUnits !== inputBaseUnits ||
          !isPositiveU64String(result.outputBaseUnits) || !Number.isSafeInteger(result.expiresAtMs) ||
          remainingMs <= EXPIRY_MARGIN_MS || remainingMs > SWAP_EXIT_QUOTE_TTL_MS + 5_000
        ) throw new GatewayError('Invalid swap quote.', 0, 'quote_invalid');
        failures = 0;
        setQuote({ request, state: result });
        setRecent((previous) => {
          const next = new Map(previous);
          next.delete(request.key);
          next.set(request.key, result);
          if (next.size > MAX_RECENT_PREVIEWS) {
            const oldest = next.keys().next().value;
            if (oldest !== undefined) next.delete(oldest);
          }
          return next;
        });
        if (selfRefresh) {
          const durationMs = performance.now() - started;
          const report = () => recordClientTelemetry({ operation: 'swap.quote.preview', outcome: 'ok', durationMs });
          if (typeof requestIdleCallback === 'function') requestIdleCallback(report);
        }
        scheduleRefresh(activeSigner, result.expiresAtMs);
      } catch (cause) {
        if (controller.signal.aborted) return;
        const problem = classifyQuoteProblem(cause);
        if (problem === 'rejected') {
          setQuote({ request, state: problem });
          return;
        }
        // One failed refresh is not the end of the quote: keep what is on screen (it reads as
        // refreshing, held), or keep loading, and try again with backoff. Only a run of failures says
        // unavailable, and even then it keeps retrying so it recovers on its own.
        failures += 1;
        const explain = failures >= FAILURES_BEFORE_UNAVAILABLE || problem === 'clock';
        setQuote((current) => {
          if (!explain && current?.request === request && typeof current.state !== 'string' &&
            current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
          return { request, state: explain ? problem : 'loading' };
        });
        const base = cause instanceof GatewayError && cause.status === 429 ? RATE_LIMIT_RETRY_MS : RETRY_BASE_MS;
        const backoffMs = Math.min(RETRY_MAX_MS, base * 2 ** (failures - 1));
        const retryAfterMs = cause instanceof GatewayError ? cause.retryAfterMs ?? 0 : 0;
        const delayMs = Math.max(retryAfterMs, backoffMs * (1 + Math.random() * 0.2));
        if (typeof follow !== 'number' || Date.now() + delayMs < follow) {
          timer = setTimeout(() => void load(activeSigner), delayMs);
        } else {
          timer = setTimeout(() => setQuote({ request, state: 'unavailable' }), Math.max(0, follow - Date.now()));
        }
      }
    }

    const cached = readRecent(request.key);
    if (cached !== undefined && cached.expiresAtMs - EXPIRY_MARGIN_MS > Date.now()) {
      setQuote({ request, state: cached });
      scheduleRefresh(signer, cached.expiresAtMs);
    } else if (selfRefresh) {
      timer = setTimeout(() => void load(signer), INPUT_SETTLE_MS);
    } else {
      void load(signer);
    }
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [follow, inputMint, outputMint, inputBaseUnits, origin, request, selfRefresh, setRecent, signer]);

  if (amount === null || amount <= 0n) return null;
  if (origin === null || signer === null || inputMint === outputMint || !isPositiveU64String(inputBaseUnits)) {
    return 'unavailable';
  }
  if (typeof follow === 'number' && follow <= Date.now()) return 'unavailable';
  if (quote?.request !== request) {
    const cached = recent.get(request.key);
    return cached !== undefined && cached.expiresAtMs - EXPIRY_MARGIN_MS > Date.now()
      ? BigInt(cached.outputBaseUnits)
      : 'loading';
  }
  if (typeof quote.state === 'string') return quote.state;
  if (quote.state.expiresAtMs + REFRESH_GRACE_MS <= Date.now()) return 'loading';
  return BigInt(quote.state.outputBaseUnits);
}

function classifyQuoteProblem(cause: unknown): QuoteProblem {
  if (!(cause instanceof GatewayError)) return 'unavailable';
  if (cause.status === 429) return 'rate_limited';
  switch (cause.code) {
    case 'swap_route_unavailable': return 'no_route';
    case 'swap_quote_rejected': return 'rejected';
    case 'auth_expired': return 'clock';
    case 'quote_invalid': return 'invalid';
    case 'request_timeout':
    case 'swap_quote_timeout': return 'timeout';
    case 'network_error': return 'connection';
    default: return 'unavailable';
  }
}
