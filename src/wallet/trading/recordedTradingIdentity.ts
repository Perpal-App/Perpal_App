import { ed25519 } from '@noble/curves/ed25519.js';
import { base58 } from '@scure/base';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  DERIVATION_VERSION,
  deriveTradingWalletGeneration,
  type DerivedTradingWallet,
  type TradingWalletIdentity,
} from '@/wallet/trading/derivation';

export type RecoveryCandidate = {
  readonly rootSecretKey: Uint8Array;
  readonly wallet: DerivedTradingWallet;
};

export function signerForDerivedWallet(
  wallet: Pick<DerivedTradingWallet, 'address' | 'secretKey'>,
): GatewayRequestSigner {
  const publicKey = base58.decode(wallet.address);
  return {
    publicKey,
    sign: async (message) => ed25519.sign(message, wallet.secretKey),
  };
}

/** Recovers a recorded generation when it belongs to the retained deterministic root. */
export function deriveRecordedTradingWallet(
  candidate: RecoveryCandidate,
  mainWalletAddress: string,
  recorded: TradingWalletIdentity,
): DerivedTradingWallet | null {
  if (recorded.generation === 0) {
    const secretKey = candidate.rootSecretKey.slice();
    if (base58.encode(ed25519.getPublicKey(secretKey)) !== recorded.address) {
      secretKey.fill(0);
      return null;
    }
    return { ...recorded, secretKey };
  }
  if (recorded.version !== DERIVATION_VERSION) return null;
  const wallet = deriveTradingWalletGeneration(
    candidate.rootSecretKey,
    mainWalletAddress,
    recorded.generation,
  );
  if (wallet.address === recorded.address) return wallet;
  wallet.secretKey.fill(0);
  return null;
}
