import { ed25519 } from '@noble/curves/ed25519.js';
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';

import type { LegacyTransactionAuthority } from '@/integrations/solana/signedLegacyTransaction';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import type { VersionedTransactionAuthority } from '@/integrations/solana/signedVersionedTransaction';
import { assertReviewedWalletMessage, type WalletApproval } from '@/integrations/solana/reviewedWalletMessage';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

type VersionedWalletProvider = {
  request(input: {
    readonly method: 'signTransaction';
    readonly params: { readonly transaction: VersionedTransaction; readonly approval?: WalletApproval | undefined };
  }): Promise<{ readonly signedTransaction: VersionedTransaction }>;
};

type LegacyWalletProvider = {
  request(input: {
    readonly method: 'signTransaction';
    readonly params: { readonly transaction: Transaction; readonly approval?: WalletApproval | undefined };
  }): Promise<{ readonly signedTransaction: Transaction }>;
};

/**
 * Adapts a wallet without trusting the returned object.
 * Verify the reviewed intent and signature before simulation or submission.
 */
export function createWalletVersionedTransactionAuthority(input: {
  readonly address: string;
  readonly provider: VersionedWalletProvider;
  readonly externalWallet?: true;
  readonly supportsLighthouseGuards?: true;
}): VersionedTransactionAuthority {
  const publicKey = new PublicKey(input.address);
  const publicKeyBytes = publicKey.toBytes();

  return {
    publicKey: publicKeyBytes,
    ...(input.externalWallet ? { externalWallet: true } : {}),
    ...(input.supportsLighthouseGuards === true ? { supportsLighthouseGuards: true } : {}),
    signTransaction: async (transaction, allowGuards, approval) => {
      const message = transaction.message.serialize();
      const requiredSigners = transaction.message.staticAccountKeys.slice(
        0,
        transaction.message.header.numRequiredSignatures,
      );
      if (!requiredSigners[0]?.equals(publicKey) ||
          requiredSigners.length !== 1 ||
          transaction.signatures.some((signature) => signature.some((byte) => byte !== 0))) {
        throw new Error('The transaction requested unexpected signers.');
      }

      const { signedTransaction } = await input.provider.request({
        method: 'signTransaction',
        params: { transaction, ...(approval === undefined ? {} : { approval }) },
      });
      const returned = signedTransaction.message;
      assertReviewedWalletMessage(message, returned, allowGuards && input.supportsLighthouseGuards, true);
      const signature = signedTransaction.signatures[0];

      if (
        signedTransaction.signatures.length !== requiredSigners.length ||
        signature === undefined ||
        signature.length !== 64 ||
        !ed25519.verify(signature, returned.serialize(), publicKeyBytes)
      ) {
        throw new TransactionSigningError('Invalid wallet signature.', 'signature_invalid');
      }

      return signedTransaction;
    },
  };
}

export function createWalletLegacyTransactionAuthority(input: {
  readonly address: string;
  readonly provider: LegacyWalletProvider;
  readonly externalWallet?: true;
  readonly supportsLighthouseGuards?: true;
}): LegacyTransactionAuthority {
  const publicKey = new PublicKey(input.address);
  const publicKeyBytes = publicKey.toBytes();

  return {
    publicKey: publicKeyBytes,
    ...(input.externalWallet ? { externalWallet: true } : {}),
    ...(input.supportsLighthouseGuards === true ? { supportsLighthouseGuards: true } : {}),
    signTransaction: async (transaction, allowGuards, approval) => {
      const message = transaction.serializeMessage();
      if (
        transaction.signatures.length !== 1 ||
        !transaction.signatures[0]?.publicKey.equals(publicKey)
      ) {
        throw new Error('The public-wallet transfer requested an unexpected signer.');
      }

      const { signedTransaction } = await input.provider.request({
        method: 'signTransaction',
        params: { transaction, ...(approval === undefined ? {} : { approval }) },
      });
      const returned = signedTransaction.compileMessage();
      assertReviewedWalletMessage(message, returned, allowGuards && input.supportsLighthouseGuards, true);
      const signature = signedTransaction.signatures.find(
        (entry) => entry.publicKey.equals(publicKey),
      )?.signature;

      if (
        signedTransaction.signatures.length !== 1 ||
        signature === null ||
        signature === undefined ||
        signature.length !== 64 ||
        !ed25519.verify(signature, returned.serialize(), publicKeyBytes)
      ) {
        throw new TransactionSigningError('Invalid wallet signature.', 'signature_invalid');
      }

      return signedTransaction;
    },
  };
}

/**
 * Wallet signer for a two-authority transaction.
 *
 * Unlike the ordinary legacy adapter, this intentionally accepts exactly two required signer slots:
 * the wallet first as fee payer and the designated co-signer second. The wallet can fill only its own slot.
 */
export function createWalletMultiAuthorityLegacySigner(input: {
  readonly address: string;
  readonly coSignerAddress: string;
  readonly provider: LegacyWalletProvider;
  readonly externalWallet?: true;
  readonly supportsLighthouseGuards?: true;
}): PublicMultiAuthorityLegacySigner {
  const publicKey = new PublicKey(input.address);
  const coSigner = new PublicKey(input.coSignerAddress);
  const publicKeyBytes = publicKey.toBytes();

  return {
    publicKey: publicKeyBytes,
    ...(input.externalWallet ? { externalWallet: true } : {}),
    ...(input.supportsLighthouseGuards === true ? { supportsLighthouseGuards: true } : {}),
    signTransaction: async (transaction, allowGuards, approval) => {
      const message = transaction.serializeMessage();
      const [publicSlot, coSignerSlot] = transaction.signatures;
      if (
        transaction.signatures.length !== 2 ||
        !transaction.feePayer?.equals(publicKey) ||
        !publicSlot?.publicKey.equals(publicKey) ||
        !coSignerSlot?.publicKey.equals(coSigner) ||
        transaction.signatures.some((entry) => entry.signature !== null)
      ) {
        throw new Error('The transaction requested unexpected signers.');
      }

      const { signedTransaction } = await input.provider.request({
        method: 'signTransaction',
        params: { transaction, ...(approval === undefined ? {} : { approval }) },
      });
      const returned = signedTransaction.compileMessage();
      assertReviewedWalletMessage(message, returned, allowGuards && input.supportsLighthouseGuards, true);
      const [signedPublic, signedCoSigner] = signedTransaction.signatures;
      const signature = signedPublic?.signature;
      if (
        signedTransaction.signatures.length !== 2 ||
        !signedTransaction.feePayer?.equals(publicKey) ||
        !signedPublic?.publicKey.equals(publicKey) ||
        !signedCoSigner?.publicKey.equals(coSigner) ||
        signedCoSigner.signature !== null ||
        signature === null ||
        signature === undefined ||
        signature.length !== 64 ||
        !ed25519.verify(signature, returned.serialize(), publicKeyBytes)
      ) {
        throw new TransactionSigningError('Invalid wallet signature.', 'signature_invalid');
      }

      return signedTransaction;
    },
  };
}
