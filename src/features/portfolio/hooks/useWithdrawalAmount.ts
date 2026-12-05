import { useCallback, useEffect, useRef, useState } from 'react';

import { formatTokenAmount, type WithdrawableToken } from '@/features/portfolio/components/withdrawalAssets';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';
import { quoteNativeWithdrawalMaximum } from '@/integrations/solana/nativeWithdrawalQuote';
import { showAppToast } from '@/storage/appToast';

export function useWithdrawalAmount(
  owner: string | null,
  rpcUrl: string | null,
  signer: GatewayRequestSigner | null,
) {
  const [entry, setEntry] = useState<{ amount: string; maximumOwner: string | null }>({
    amount: '', maximumOwner: null,
  });
  const [checkingMaximum, setCheckingMaximum] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    setCheckingMaximum(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [owner, rpcUrl, signer]);

  const setAmount = useCallback((amount: string, nativeMaximum = false) => {
    setEntry({ amount, maximumOwner: nativeMaximum ? owner : null });
  }, [owner]);

  const fillMaximum = async ({ asset, baseUnits }: WithdrawableToken) => {
    if (request.current !== null || baseUnits === null || baseUnits <= 0n) return;
    if (asset.kind === 'spl') {
      setAmount(formatTokenAmount(baseUnits, asset.decimals));
      return;
    }
    if (owner === null || rpcUrl === null || signer === null) {
      showAppToast({ outcome: 'error', message: 'Wallet not ready. Try again.' });
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    setCheckingMaximum(true);
    try {
      const maximum = await quoteNativeWithdrawalMaximum(owner, { rpcUrl, signer, signal: abort.signal });
      if (!abort.signal.aborted) setAmount(formatTokenAmount(maximum, asset.decimals), true);
    } catch (cause) {
      if (!abort.signal.aborted) {
        showAppToast({
          outcome: 'error',
          message: cause instanceof DirectWithdrawalError && cause.code === 'insufficient_sol'
            ? cause.message : 'Couldn’t check the amount.',
        });
      }
    } finally {
      if (request.current === abort) {
        request.current = null;
        setCheckingMaximum(false);
      }
    }
  };

  return {
    amount: entry.maximumOwner === null || entry.maximumOwner === owner ? entry.amount : '',
    nativeMaximum: entry.maximumOwner !== null && entry.maximumOwner === owner,
    checkingMaximum,
    fillMaximum,
    setAmount,
  };
}
