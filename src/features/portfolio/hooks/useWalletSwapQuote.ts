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
/** Consecutive failures before the quote is reported unavailable (it keeps retrying behind that). */
const FAILURES_BEFORE_UNAVAILABLE = 3;
type QuoteState = WalletSwapPairQuote | 'loading' | 'unavailable' | 'no_route';
type Request = { readonly key: string };
type Held = { readonly request: Request; readonly state: QuoteState };
type WalletSwapQuoteValue = bigint | 'loading' | 'unavailable' | 'no_route' | null;

/**
 * Indicative prices for wallet previews and swap-back estimates.
 *
 * `follow` ties the quote to another one instead of its own clock: it is fetched again exactly when
 * `follow` changes (the swap's quote refreshed) and never on its own expiry, so it refreshes in step with
 * the countdown the reader sees rather than in the middle of it. Without it, the quote refreshes itself
 * as it expires.
 */
export function useWalletSwapQuote(
  origin: string | null,
  inputMint: string,
  outputMint: string,
  amount: bigint | null,
  signer: GatewayRequestSigner | null,
  follow?: string | number | null,
): WalletSwapQuoteValue {
  const [quote, setQuote] = useState<Held | null>(null);
  const [recent, setRecent] = useState<ReadonlyMap<string, WalletSwapPairQuote>>(() => new Map());
  const inputBaseUnits = amount?.toString() ?? '';
  const selfRefresh = follow === undefined;
  const key = `${origin}:${signer?.publicKey ?? ''}:${inputMint}:${outputMint}:${inputBaseUnits}:${follow ?? ''}`;
  const request = useMemo<Request>(() => ({ key }), [key, signer]);
  const readRecent = useEffectEvent((requestKey: string) => recent.get(requestKey));

  useEffect(() => {
    if (origin === null || signer === null || inputMint === outputMint || !isPositiveU64String(inputBaseUnits)) return undefined;
    const controller = new AbortController();
    const url = new URL(WALLET_SWAP_QUOTE_PATH, origin).toString();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    async function load(activeSigner: GatewayRequestSigner) {
      const started = performance.now();
      const pendingState = failures >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'loading';
      // A refresh of the same request keeps the quote on screen until the new one lands.
      setQuote((current) => {
        if (current?.request !== request) return current;
        if (typeof current.state !== 'string' &&
          current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
        return current.state === pendingState ? current : { request, state: pendingState };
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
        ) throw new Error('Invalid swap quote.');
        failures = 0;
        setQuote({ request, state: result });
        if (selfRefresh) {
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
          const durationMs = performance.now() - started;
          const report = () => recordClientTelemetry({ operation: 'swap.quote.preview', outcome: 'ok', durationMs });
          if (typeof requestIdleCallback === 'function') requestIdleCallback(report);
        }
        if (!selfRefresh) {
          // This quote lives 15 s and the swap's quote it follows 30 s. It used to go unavailable when
          // its own 15 s ran out, so the swap-back estimate vanished halfway through every countdown.
          // Fetched again before it expires while the followed quote stands; unavailable only once
          // that quote is over too (a new one brings a new key and a fresh fetch).
          const followUntil = typeof follow === 'number' ? follow : Number.POSITIVE_INFINITY;
          const refreshAtMs = result.expiresAtMs - EXPIRY_MARGIN_MS;
          timer = refreshAtMs < followUntil
            ? setTimeout(() => void load(activeSigner), Math.max(0, refreshAtMs - Date.now()))
            : setTimeout(() => setQuote({ request, state: 'unavailable' }), Math.max(0, followUntil - Date.now()));
          return;
        }
        timer = setTimeout(
          () => void load(activeSigner),
          Math.max(0, result.expiresAtMs - EXPIRY_MARGIN_MS - Date.now()),
        );
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof GatewayError && cause.code === 'swap_route_unavailable') {
          setQuote({ request, state: 'no_route' });
          return;
        }
        // One failed refresh is not the end of the quote: keep what is on screen (it reads as
        // refreshing, held), or keep loading, and try again with backoff. Only a run of failures says
        // unavailable, and even then it keeps retrying so it recovers on its own.
        failures += 1;
        const unavailable = failures >= FAILURES_BEFORE_UNAVAILABLE;
        setQuote((current) => {
          if (!unavailable && current?.request === request && typeof current.state !== 'string' &&
            current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
          return { request, state: unavailable ? 'unavailable' : 'loading' };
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

    const cached = selfRefresh ? readRecent(request.key) : undefined;
    if (cached !== undefined && cached.expiresAtMs - EXPIRY_MARGIN_MS > Date.now()) {
      setQuote({ request, state: cached });
      timer = setTimeout(() => void load(signer), Math.max(0, cached.expiresAtMs - EXPIRY_MARGIN_MS - Date.now()));
    } else {
      void load(signer);
    }
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [follow, inputMint, outputMint, inputBaseUnits, origin, request, selfRefresh, signer]);

  if (amount === null || amount <= 0n) return null;
  if (origin === null || signer === null || inputMint === outputMint || !isPositiveU64String(inputBaseUnits)) {
    return 'unavailable';
  }
  if (quote?.request !== request) {
    const cached = selfRefresh ? recent.get(request.key) : undefined;
    return cached !== undefined && cached.expiresAtMs - EXPIRY_MARGIN_MS > Date.now()
      ? BigInt(cached.outputBaseUnits)
      : 'loading';
  }
  if (typeof quote.state === 'string') return quote.state;
  if (!selfRefresh && typeof follow === 'number' && follow <= Date.now()) return 'unavailable';
  if (quote.state.expiresAtMs + REFRESH_GRACE_MS <= Date.now()) return 'loading';
  return BigInt(quote.state.outputBaseUnits);
}
