import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import type { VersionedTransactionAuthority } from '@/integrations/solana/signedVersionedTransaction';
import { createContext, useContext } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { TradingWalletIdentity } from '@/wallet/trading/derivation';
import type { PhoenixOneTapSession } from './usePhoenixOneTapSession';

export type TradingSessionStatus =
  | 'waiting-for-wallet'
  | 'restoring'
  | 'ready'
  | 'error';

export type PreviousWalletStatus =
  | 'restoring'
  | 'activating'
  | 'ready'
  | 'recovery-required'
  | 'error';

export type TradingSessionRecovery = {
  readonly reason: 'mismatch' | 'version-upgrade';
  readonly recorded: TradingWalletIdentity;
  readonly derived: TradingWalletIdentity;
};

export type TradingSession = {
  readonly status: TradingSessionStatus;
  readonly mainWalletAddress: string | null;
  /** The former trading account when present. External wallets use only the main account. */
  readonly address: string | null;
  readonly feePayerSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly versionedSigner: (owner: string) => Promise<VersionedTransactionAuthority>;
  /** The default is fee payer. Only the Arena guest explicitly selects the second signer slot. */
  readonly phoenixSigner: (coSignerAddress?: string, signingSlot?: 0 | 1) => Promise<PublicMultiAuthorityLegacySigner>;
  readonly phoenixOneTap?: PhoenixOneTapSession | null;
  readonly signer: GatewayRequestSigner | null;
  readonly previousWalletSigner: GatewayRequestSigner | null;
  readonly priceAlertSigner: GatewayRequestSigner | null;
  readonly generation: number;
  readonly recovery: TradingSessionRecovery | null;
  readonly error: string | null;
  readonly recover: () => Promise<void>;
  readonly retryRestore: () => void;
};

export const TradingSessionContext = createContext<TradingSession | null>(null);

export function useTradingSession(): TradingSession {
  const session = useContext(TradingSessionContext);
  if (session === null) {
    throw new Error('useTradingSession must be used inside TradingSessionProvider.');
  }
  return session;
}
