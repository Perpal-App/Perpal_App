import { Transaction, VersionedTransaction } from '@solana/web3.js';

import type { MobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
import type { WalletApproval } from '@/integrations/solana/reviewedWalletMessage';
import {
  createWalletLegacyTransactionAuthority,
  createWalletMultiAuthorityLegacySigner,
  createWalletVersionedTransactionAuthority,
} from '@/integrations/solana/walletTransactionAuthority';

import type { TradingSession } from './TradingSessionContext';

const noSetupNeeded = async () => undefined;

export function createMobileTradingSession(wallet: MobileWalletSession): TradingSession {
  const address = wallet.address;
  return {
    address: null,
    error: null,
    feePayerSigner: async () => { throw new Error('No previous trading wallet.'); },
    generation: 0,
    mainWalletAddress: address,
    phoenixSigner: async (coSignerAddress, signingSlot = 0) => {
      const provider = {
        request: async ({ params: { transaction, approval } }: {
          params: { transaction: Transaction; approval?: WalletApproval | undefined };
        }) => ({
          signedTransaction: Transaction.from(await wallet.signTransaction(transaction.serialize({
            requireAllSignatures: false,
            verifySignatures: false,
          }), approval)),
        }),
      };
      const options = { address, provider, externalWallet: true, supportsLighthouseGuards: true } as const;
      return coSignerAddress === undefined
        ? createWalletLegacyTransactionAuthority(options)
        : createWalletMultiAuthorityLegacySigner({ ...options, coSignerAddress, signingSlot });
    },
    previousWalletSigner: null,
    priceAlertSigner: wallet.signer,
    recover: noSetupNeeded,
    recovery: null,
    retryRestore: () => undefined,
    signer: wallet.signer,
    status: 'ready',
    versionedSigner: async (owner) => {
      if (owner !== address) throw new Error('The active wallet changed.');
      return createWalletVersionedTransactionAuthority({
        address,
        externalWallet: true,
        supportsLighthouseGuards: true,
        provider: {
          request: async ({ params: { transaction, approval } }) => ({
            signedTransaction: VersionedTransaction.deserialize(await wallet.signTransaction(transaction.serialize(), approval)),
          }),
        },
      });
    },
  };
}
