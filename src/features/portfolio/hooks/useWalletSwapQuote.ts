import { useEffect, useState } from 'react';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  isPositiveU64String,
  SWAP_EXIT_QUOTE_TTL_MS,
  WALLET_SWAP_QUOTE_OPERATION,
  WALLET_SWAP_QUOTE_PATH,
  type WalletSwapPairQuote,
} from '@/integrations/solana/swapExitQuoteProtocol';

const QUOTE_DEBOUNCE_MS = 350;
/**
 * How long past its expiry a quote stays on screen while its refresh is in flight. The refresh starts
 * at expiry, so without this every refresh blanked the figure for the length of a request, and the rows
 * built on it vanished and came back: the jitter. Display only; signing always re-prepares its plan.
 */
const REFRESH_GRACE_MS = 8_000;
/** A failed quote retries after 2 s, 4 s, 8 s … at most 15 s apart, while the request stands. */
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 15_000;
/** Consecutive failures before the quote is reported unavailable (it keeps retrying behind that). */
const FAILURES_BEFORE_UNAVAILABLE = 3;
type QuoteState = WalletSwapPairQuote | 'loading' | 'unavailable';
type Held = { readonly key: string; readonly state: QuoteState; readonly refreshing: boolean };
export type WalletSwapQuoteValue = bigint | 'loading' | 'unavailable' | null;

export function useWalletSwapQuote(
  origin: string | null,
  inputMint: string,
  outputMint: string,
  amount: bigint | null,
  signer: GatewayRequestSigner | null,
): WalletSwapQuoteValue {
  return useWalletSwapQuoteState(origin, inputMint, outputMint, amount, signer).value;
}

/**
 * The quote, when it next refreshes (`expiresAtMs`, null until there is one), and whether a refresh of
 * the quote on screen is in flight (`refreshing`), for a countdown and a held action.
 */
export function useWalletSwapQuoteState(
  origin: string | null,
  inputMint: string,
  outputMint: string,
  amount: bigint | null,
  signer: GatewayRequestSigner | null,
): { readonly value: WalletSwapQuoteValue; readonly expiresAtMs: number | null; readonly refreshing: boolean } {
  const [quote, setQuote] = useState<Held | null>(null);
  const inputBaseUnits = amount?.toString() ?? '';
  const key = `${origin}:${signer?.publicKey ?? ''}:${inputMint}:${outputMint}:${inputBaseUnits}`;

  useEffect(() => {
    if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) return undefined;
    const controller = new AbortController();
    const url = new URL(WALLET_SWAP_QUOTE_PATH, origin).toString();
    let timer = setTimeout(() => void load(signer), QUOTE_DEBOUNCE_MS);
    let failures = 0;

    async function load(activeSigner: GatewayRequestSigner) {
      // A refresh of the same request keeps the quote on screen until the new one lands.
      setQuote((current) => {
        if (current?.key === key && typeof current.state !== 'string' &&
          current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return { ...current, refreshing: true };
        return { key, state: failures >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'loading', refreshing: false };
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
          remainingMs <= 0 || remainingMs > SWAP_EXIT_QUOTE_TTL_MS + 5_000
        ) throw new Error('Invalid swap quote.');
        failures = 0;
        setQuote({ key, state: result, refreshing: false });
        timer = setTimeout(() => void load(activeSigner), remainingMs);
      } catch {
        if (controller.signal.aborted) return;
        // One failed refresh is not the end of the quote: keep what is on screen (it reads as
        // refreshing, held), or keep loading, and try again with backoff. Only a run of failures says
        // unavailable, and even then it keeps retrying so it recovers on its own.
        failures += 1;
        setQuote((current) => {
          if (failures < FAILURES_BEFORE_UNAVAILABLE && current?.key === key && typeof current.state !== 'string' &&
            current.state.expiresAtMs + REFRESH_GRACE_MS > Date.now()) return { ...current, refreshing: true };
          return { key, state: failures >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'loading', refreshing: false };
        });
        const retryDelay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (failures - 1));
        timer = setTimeout(() => void load(activeSigner), retryDelay * (0.8 + Math.random() * 0.2));
      }
    }

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [inputMint, outputMint, inputBaseUnits, key, origin, signer]);

  if (amount === null || amount <= 0n) return { value: null, expiresAtMs: null, refreshing: false };
  if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) {
    return { value: 'unavailable', expiresAtMs: null, refreshing: false };
  }
  if (quote?.key !== key) return { value: 'loading', expiresAtMs: null, refreshing: false };
  if (typeof quote.state === 'string') return { value: quote.state, expiresAtMs: null, refreshing: false };
  const now = Date.now();
  return quote.state.expiresAtMs + REFRESH_GRACE_MS > now
    // Expired counts as refreshing from its first millisecond, whether or not the request has started.
    ? { value: BigInt(quote.state.outputBaseUnits), expiresAtMs: quote.state.expiresAtMs, refreshing: quote.refreshing || quote.state.expiresAtMs <= now }
    : { value: 'loading', expiresAtMs: null, refreshing: false };
}
