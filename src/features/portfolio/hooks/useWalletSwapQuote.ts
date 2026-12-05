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

type QuoteState = WalletSwapPairQuote | 'loading' | 'unavailable';

export function useWalletSwapQuote(
  origin: string | null,
  inputMint: string,
  outputMint: string,
  amount: bigint | null,
  signer: GatewayRequestSigner | null,
): bigint | 'loading' | 'unavailable' | null {
  const [quote, setQuote] = useState<{ key: string; state: QuoteState } | null>(null);
  const inputBaseUnits = amount?.toString() ?? '';
  const key = `${origin}:${signer?.publicKey ?? ''}:${inputMint}:${outputMint}:${inputBaseUnits}`;

  useEffect(() => {
    if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) return undefined;
    const controller = new AbortController();
    const url = new URL(WALLET_SWAP_QUOTE_PATH, origin).toString();
    let timer = setTimeout(() => void load(signer), QUOTE_DEBOUNCE_MS);

    async function load(activeSigner: GatewayRequestSigner) {
      setQuote({ key, state: 'loading' });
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
        setQuote({ key, state: result });
        timer = setTimeout(() => void load(activeSigner), remainingMs);
      } catch {
        if (!controller.signal.aborted) setQuote({ key, state: 'unavailable' });
      }
    }

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [inputMint, outputMint, inputBaseUnits, key, origin, signer]);

  if (amount === null || amount <= 0n) return null;
  if (origin === null || signer === null || !isPositiveU64String(inputBaseUnits)) return 'unavailable';
  if (quote?.key !== key) return 'loading';
  if (typeof quote.state === 'string') return quote.state;
  return quote.state.expiresAtMs > Date.now() ? BigInt(quote.state.outputBaseUnits) : 'loading';
}
