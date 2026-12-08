import { useEffect, useState } from 'react';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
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
/** A failed quote retries after 2 s, 4 s, 8 s … at most 15 s apart, while the request stands. */
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 15_000;
/** Consecutive failures before the quote is reported unavailable (it keeps retrying behind that). */
const FAILURES_BEFORE_UNAVAILABLE = 3;
type QuoteState = WalletSwapPairQuote | 'loading' | 'unavailable';
type Held = { readonly key: string; readonly state: QuoteState };
type WalletSwapQuoteValue = bigint | 'loading' | 'unavailable' | null;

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
  const inputBaseUnits = amount?.toString() ?? '';
  const selfRefresh = follow === undefined;
  const key = `${origin}:${signer?.publicKey ?? ''}:${inputMint}:${outputMint}:${inputBaseUnits}:${follow ?? ''}`;

  useEffect(() => {
    if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) return undefined;
    const controller = new AbortController();
    const url = new URL(WALLET_SWAP_QUOTE_PATH, origin).toString();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    async function load(activeSigner: GatewayRequestSigner) {
      const started = performance.now();
      const pendingState = failures >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'loading';
      // A refresh of the same request keeps the quote on screen until the new one lands.
      setQuote((current) => {
        if (current?.key !== key) return current;
        if (typeof current.state !== 'string' &&
          current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
        return current.state === pendingState ? current : { key, state: pendingState };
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
        setQuote({ key, state: result });
        if (selfRefresh) {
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
            : setTimeout(() => setQuote({ key, state: 'unavailable' }), Math.max(0, followUntil - Date.now()));
          return;
        }
        timer = setTimeout(
          () => void load(activeSigner),
          Math.max(0, result.expiresAtMs - EXPIRY_MARGIN_MS - Date.now()),
        );
      } catch {
        if (controller.signal.aborted) return;
        // One failed refresh is not the end of the quote: keep what is on screen (it reads as
        // refreshing, held), or keep loading, and try again with backoff. Only a run of failures says
        // unavailable, and even then it keeps retrying so it recovers on its own.
        failures += 1;
        setQuote((current) => {
          if (failures < FAILURES_BEFORE_UNAVAILABLE && current?.key === key && typeof current.state !== 'string' &&
            current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return current;
          return { key, state: failures >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'loading' };
        });
        const retryDelay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (failures - 1));
        timer = setTimeout(() => void load(activeSigner), retryDelay * (0.8 + Math.random() * 0.2));
      }
    }

    void load(signer);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [follow, inputMint, outputMint, inputBaseUnits, key, origin, selfRefresh, signer]);

  if (amount === null || amount <= 0n) return null;
  if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) {
    return 'unavailable';
  }
  if (quote?.key !== key) return 'loading';
  if (typeof quote.state === 'string') return quote.state;
  if (!selfRefresh && typeof follow === 'number' && follow <= Date.now()) return 'unavailable';
  if (quote.state.expiresAtMs + REFRESH_GRACE_MS <= Date.now()) return 'loading';
  return BigInt(quote.state.outputBaseUnits);
}
