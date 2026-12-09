import { useCallback, useEffect, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchPhoenixWithdrawalTerms } from '@/integrations/perps/phoenix/phoenixWithdrawal';

type FeeQuote = {
  readonly signer: GatewayRequestSigner;
  readonly apiOrigin: string;
  readonly feeBaseUnits: bigint | null;
};

/** How long a fee quote is reused for display. A withdrawal always re-reads the terms before signing. */
const QUOTE_REUSE_MS = 60_000;
/**
 * The last successful quote, shared across mounts, so reopening the Send card shows its assets at once
 * instead of waiting on the fee request again. Memory only; tied to the signer that fetched it.
 */
let lastQuote: (FeeQuote & { readonly atMs: number }) | null = null;

function reusableQuote(apiOrigin: string, signer: GatewayRequestSigner | null): FeeQuote | null {
  return lastQuote !== null
    && lastQuote.signer === signer
    && lastQuote.apiOrigin === apiOrigin
    && Date.now() - lastQuote.atMs < QUOTE_REUSE_MS
    ? lastQuote
    : null;
}

export function usePhoenixWithdrawalFee(
  apiOrigin: string,
  rpcUrl: string,
  signer: GatewayRequestSigner | null,
  hasCollateral: boolean,
) {
  const [quote, setQuote] = useState<FeeQuote | null>(() => reusableQuote(apiOrigin, signer));

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (!apiOrigin || !rpcUrl || signer === null) throw new Error('Phoenix withdrawal fee is unavailable.');
    try {
      const terms = await fetchPhoenixWithdrawalTerms(apiOrigin, { rpcUrl, signer, signal });
      if (signal.aborted) throw new Error('Phoenix fee request cancelled.');
      const next = { signer, apiOrigin, feeBaseUnits: terms.feeBaseUnits };
      lastQuote = { ...next, atMs: Date.now() };
      setQuote(next);
      return terms;
    } catch {
      if (!signal.aborted) setQuote({ signer, apiOrigin, feeBaseUnits: null });
      throw new Error('Phoenix withdrawal fee is unavailable.');
    }
  }, [apiOrigin, rpcUrl, signer]);

  useEffect(() => {
    if (!hasCollateral || signer === null || !apiOrigin) return;
    const reusable = reusableQuote(apiOrigin, signer);
    if (reusable !== null) {
      setQuote(reusable);
      return;
    }
    const abort = new AbortController();
    void refresh(abort.signal).catch(() => undefined);
    return () => abort.abort();
  }, [apiOrigin, hasCollateral, refresh, signer]);

  const current = hasCollateral && quote?.signer === signer && quote.apiOrigin === apiOrigin ? quote : null;
  return {
    feeBaseUnits: current?.feeBaseUnits ?? null,
    feeUnavailable: current !== null && current.feeBaseUnits === null,
    loadingFee: hasCollateral && current === null,
    refresh,
  };
}
