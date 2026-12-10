import { Transaction, VersionedTransaction } from '@solana/web3.js';

import type { MobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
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
    phoenixSigner: async (coSignerAddress) => {
      const provider = {
        request: async ({ params: { transaction } }: { params: { transaction: Transaction } }) => ({
          signedTransaction: Transaction.from(await wallet.signTransaction(transaction.serialize({
            requireAllSignatures: false,
            verifySignatures: false,
          }))),
        }),
      };
      return coSignerAddress === undefined
        ? createWalletLegacyTransactionAuthority({ address, provider, supportsLighthouseGuards: true })
        : createWalletMultiAuthorityLegacySigner({ address, provider, coSignerAddress, supportsLighthouseGuards: true });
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
        supportsLighthouseGuards: true,
        provider: {
          request: async ({ params: { transaction } }) => ({
            signedTransaction: VersionedTransaction.deserialize(await wallet.signTransaction(transaction.serialize())),
          }),
        },
      });
    },
  };
}
