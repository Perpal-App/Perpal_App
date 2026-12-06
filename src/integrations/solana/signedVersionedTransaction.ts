import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { PublicKey, VersionedTransaction } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import {
  confirmSignature,
  SEND_TRANSACTION_MAX_RETRIES,
  type SubmittedTransactionResult,
} from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

/**
 * Owns the on-chain transaction signature only. Gateway RPC authentication is
 * deliberately supplied separately so the Privy wallet can authorize the
 * transaction while the trading signer authenticates the RPC call.
 */
export type VersionedTransactionAuthority = {
  readonly publicKey: Uint8Array;
  readonly signTransaction: (
    transaction: VersionedTransaction,
  ) => Promise<VersionedTransaction>;
};

export async function signAndSubmitVersionedTransaction(input: {
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly operationLabel?: string;
  readonly rpcUrl: string;
  /** Authenticates gateway build, simulation, submission, and status requests. */
  readonly signer: GatewayRequestSigner;
  readonly transactionAuthority: VersionedTransactionAuthority | Promise<VersionedTransactionAuthority>;
  readonly transaction: VersionedTransaction;
  readonly coSign?: {
    readonly address: string;
    readonly sign: (transaction: VersionedTransaction) => Promise<VersionedTransaction>;
  };
  readonly validateBeforeSigning?: () => Promise<void>;
  /** The gateway submission still performs preflight on the exact signed bytes. */
  readonly preflightInSend?: true;
  readonly waitForConfirmation?: boolean;
  /** Null uses the RPC node's default rebroadcasts through blockhash expiry. */
  readonly providerMaxRetries?: number | null;
  readonly submissionTimeoutMs?: number;
  readonly onSigned: (
    signature: string,
    signedTransactionBase64: string,
  ) => Promise<void>;
}): Promise<SubmittedTransactionResult> {
  const operation = input.operationLabel ?? 'stablecoin conversion';
  const owner = new PublicKey(input.owner);
  const [authority, valid] = await Promise.all([
    input.transactionAuthority,
    isBlockhashValid(input.transaction.message.recentBlockhash, input.rpcUrl, input.signer),
    input.validateBeforeSigning?.(),
  ]);
  assertTransactionAuthority(input.transaction, owner, authority.publicKey, true, input.coSign?.address);

  if (!valid) {
    throw new TransactionSigningError(
      `The ${operation} expired. Prepare it again.`,
      'blockhash_expired',
    );
  }

  const message = input.transaction.message.serialize();
  const unsigned = clone(input.transaction);
  const partial = await authority.signTransaction(unsigned);
  const signed = input.coSign === undefined ? partial : await input.coSign.sign(partial);
  const signedMessage = signed.message.serialize();
  const signature = signed.signatures[0];

  if (
    !equalBytes(signedMessage, message) ||
    signed.signatures.length !== (input.coSign === undefined ? 1 : 2) ||
    signature === undefined ||
    signature.length !== 64 ||
    !ed25519.verify(signature, message, owner.toBytes()) ||
    (input.coSign !== undefined && !equalBytes(signature, partial.signatures[0]!))
  ) {
    throw new TransactionSigningError(
      'The wallet returned an invalid transaction signature.',
      'signature_invalid',
    );
  }

  const expectedSignature = base58.encode(signature);
  const signedTransactionBase64 = base64.encode(signed.serialize());
  if (!input.preflightInSend) {
    const simulation = await signedSolanaRpc<{ readonly value: { readonly err: unknown } }>({
      method: 'simulateTransaction',
      params: [signedTransactionBase64, {
        commitment: 'confirmed',
        encoding: 'base64',
        replaceRecentBlockhash: false,
        sigVerify: true,
      }],
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      timeoutMs: 12_000,
    });
    if (simulation.value.err !== null) {
      throw new TransactionSigningError(`The ${operation} preview failed.`, 'simulation_failed');
    }
  }

  await input.onSigned(expectedSignature, signedTransactionBase64);
  const submission = { ...input, expectedSignature, signedTransactionBase64 };
  return input.coSign === undefined
    ? sendVerifiedVersionedTransaction(submission)
    : submitSignedVersionedTransaction({ ...submission, coSignerAddress: input.coSign.address });
}

export async function submitSignedVersionedTransaction(input: {
  readonly expectedSignature: string;
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly operationLabel?: string;
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signer: GatewayRequestSigner;
  readonly waitForConfirmation?: boolean;
  readonly coSignerAddress?: string;
  readonly providerMaxRetries?: number | null;
  readonly submissionTimeoutMs?: number;
}): Promise<SubmittedTransactionResult> {
  const transaction = VersionedTransaction.deserialize(
    base64.decode(input.signedTransactionBase64),
  );
  const owner = new PublicKey(input.owner);
  assertTransactionAuthority(transaction, owner, owner.toBytes(), false, input.coSignerAddress);
  const signature = transaction.signatures[0];

  if (
    signature === undefined ||
    base58.encode(signature) !== input.expectedSignature ||
    !ed25519.verify(
      signature,
      transaction.message.serialize(),
      owner.toBytes(),
    ) || (input.coSignerAddress !== undefined && !ed25519.verify(
      transaction.signatures[1]!, transaction.message.serialize(), new PublicKey(input.coSignerAddress).toBytes(),
    ))
  ) {
    throw new TransactionSigningError(
      `The stored ${input.operationLabel ?? 'stablecoin conversion'} is invalid.`,
      'signature_invalid',
    );
  }

  return sendVerifiedVersionedTransaction(input);
}

async function sendVerifiedVersionedTransaction(input: {
  readonly expectedSignature: string;
  readonly idempotencyKey: string;
  readonly operationLabel?: string;
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signer: GatewayRequestSigner;
  readonly waitForConfirmation?: boolean;
  readonly providerMaxRetries?: number | null;
  readonly submissionTimeoutMs?: number;
}): Promise<SubmittedTransactionResult> {
  const submitted = await signedSolanaRpc<string>({
    method: 'sendTransaction',
    params: [
      input.signedTransactionBase64,
      {
        encoding: 'base64',
        ...(input.providerMaxRetries === null ? {} : { maxRetries: input.providerMaxRetries ?? SEND_TRANSACTION_MAX_RETRIES }),
        preflightCommitment: 'confirmed',
        skipPreflight: false,
      },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    idempotencyKey: input.idempotencyKey,
    timeoutMs: input.submissionTimeoutMs ?? 12_000,
  });

  return {
    signature: input.expectedSignature,
    status:
      submitted === input.expectedSignature
        ? input.waitForConfirmation === false
          ? 'submitted'
          : await confirm(input)
        : 'unknown',
  };
}

export async function storedVersionedTransactionIsCurrent(input: {
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signer: GatewayRequestSigner;
}): Promise<boolean> {
  const transaction = VersionedTransaction.deserialize(
    base64.decode(input.signedTransactionBase64),
  );
  return isBlockhashValid(
    transaction.message.recentBlockhash,
    input.rpcUrl,
    input.signer,
  );
}

function assertTransactionAuthority(
  transaction: VersionedTransaction,
  owner: PublicKey,
  authorityPublicKey: Uint8Array,
  requireUnsigned: boolean,
  coSignerAddress?: string,
): void {
  const requiredSigners = transaction.message.header.numRequiredSignatures;
  const feePayer = transaction.message.staticAccountKeys[0];

  if (
    requiredSigners !== (coSignerAddress === undefined ? 1 : 2) ||
    feePayer === undefined ||
    !feePayer.equals(owner) ||
    !new PublicKey(authorityPublicKey).equals(owner) ||
    transaction.signatures.length !== requiredSigners ||
    (coSignerAddress !== undefined && (
      transaction.message.staticAccountKeys[1]?.toBase58() !== coSignerAddress ||
      transaction.message.header.numReadonlySignedAccounts !== 1
    )) ||
    (requireUnsigned &&
      transaction.signatures.some((entry) =>
        entry.some((byte) => byte !== 0),
      ))
  ) {
    throw new TransactionSigningError(
      'The stablecoin conversion requested an unexpected signer.',
      'signer_mismatch',
    );
  }
}

function clone(transaction: VersionedTransaction): VersionedTransaction {
  return VersionedTransaction.deserialize(transaction.serialize());
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every(
    (byte, index) => byte === right[index],
  );
}

async function isBlockhashValid(
  blockhash: string,
  rpcUrl: string,
  signer: GatewayRequestSigner,
): Promise<boolean> {
  const response = await signedSolanaRpc<{ readonly value: boolean }>({
    method: 'isBlockhashValid',
    params: [blockhash, { commitment: 'confirmed' }],
    rpcUrl,
    signer,
  });
  return response.value;
}

/**
 * Now the shared loop rather than a second copy of it.
 *
 * The copy this replaces had the same twelve-second attempt ceiling as the legacy one and no `catch` at
 * all, so a rate-limited status read became a thrown error on a conversion that was probably fine.
 */
function confirm(input: {
  readonly expectedSignature: string;
  readonly operationLabel?: string;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
}): Promise<'confirmed' | 'submitted'> {
  return confirmSignature({
    failureMessage: `The ${input.operationLabel ?? 'stablecoin conversion'} failed on-chain.`,
    rpcUrl: input.rpcUrl,
    signature: input.expectedSignature,
    signer: input.signer,
  });
}
