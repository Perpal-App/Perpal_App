import { useEffect, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { createDeviceGatewaySession } from '@/storage/gateway-device-session';
import { logTradingWalletError } from '@/wallet/trading/tradingWalletLog';

type Result = {
  readonly address: string;
  readonly attempt: number;
  readonly signer: GatewayRequestSigner | null;
};

/** A null result is pending. A result with no signer is a setup error. */
export function usePrivyGatewaySession(address: string | null, attempt: number): Result | null {
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    setResult(null);
    if (address === null) return;
    let current = true;
    let dispose: (() => void) | undefined;
    void createDeviceGatewaySession(address, 'privy').then((credentials) => {
      if (!current) {
        credentials.dispose();
        return;
      }
      dispose = credentials.dispose;
      setResult({ address, attempt, signer: credentials.signer });
    }).catch((cause) => {
      if (!current) return;
      logTradingWalletError('restore', cause);
      setResult({ address, attempt, signer: null });
    });
    return () => {
      current = false;
      dispose?.();
    };
  }, [address, attempt]);

  return result?.address === address && result.attempt === attempt ? result : null;
}
