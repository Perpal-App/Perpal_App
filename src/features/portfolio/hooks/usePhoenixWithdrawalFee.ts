import { useCallback, useEffect, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { fetchPhoenixWithdrawalTerms } from '@/integrations/perps/phoenix/phoenixWithdrawal';

export function usePhoenixWithdrawalFee(
  apiOrigin: string,
  rpcUrl: string,
  signer: GatewayRequestSigner | null,
  hasCollateral: boolean,
) {
  const [quote, setQuote] = useState<{
    readonly signer: GatewayRequestSigner;
    readonly apiOrigin: string;
    readonly feeBaseUnits: bigint | null;
  } | null>(null);

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (!apiOrigin || !rpcUrl || signer === null) throw new Error('Phoenix withdrawal fee is unavailable.');
    try {
      const terms = await fetchPhoenixWithdrawalTerms(apiOrigin, { rpcUrl, signer, signal });
      if (signal.aborted) throw new Error('Phoenix fee request cancelled.');
      setQuote({ signer, apiOrigin, feeBaseUnits: terms.feeBaseUnits });
      return terms;
    } catch {
      if (!signal.aborted) setQuote({ signer, apiOrigin, feeBaseUnits: null });
      throw new Error('Phoenix withdrawal fee is unavailable.');
    }
  }, [apiOrigin, rpcUrl, signer]);

  useEffect(() => {
    if (!hasCollateral || signer === null || !apiOrigin) return;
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
