import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { Buffer } from 'buffer';
import { PublicKey, Transaction } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  signedSolanaRpc,
  SolanaRpcError,
} from '@/integrations/api/signedSolanaRpc';
import { assertReviewedWalletMessage, assertWalletApprovalCurrent, type WalletTransactionAuthority } from '@/integrations/solana/reviewedWalletMessage';
import { assertSignedTransactionSimulation, assertUnsignedWalletSimulation } from '@/integrations/solana/simulateSignedTransaction';
import {
  confirmSignature,
  SEND_TRANSACTION_MAX_RETRIES,
  type SubmittedTransactionResult,
} from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

export const FAST_DEPOSIT_INSTRUCTION_NAMES = [
  'ata-create',
  'transfer-checked',
  'phoenix-deposit',
] as const;

/** A public-wallet provider that signs one slot of a two-authority legacy transaction. */
export type PublicMultiAuthorityLegacySigner = WalletTransactionAuthority<Transaction>;

/**
 * Signs one exact message with Privy M and local T, persists it, then broadcasts it.
 *
 * The first signer pays the fee and the second authorizes the operation.
 */
export async function signAndSubmitMultiAuthorityLegacyTransaction(input: {
  readonly approvalExpiresAtMs?: number;
  readonly onConfirmedSlot?: (slot: number) => void;
  readonly guardedFeeLimitLamports?: bigint;
  readonly confirmationWindowMs?: number;
  readonly feePayerAddress: string;
  readonly idempotencyKey: string;
  readonly operation?: 'withdrawal' | 'phoenix_order' | 'phoenix_release' | 'phoenix_collateral';
  readonly onSigned?: (
    signature: string, signedTransactionBase64: string, lastValidBlockHeight?: number,
  ) => Promise<void>;
  readonly onSubmissionRejected?: () => Promise<void>;
  readonly publicSigner: PublicMultiAuthorityLegacySigner;
  readonly requestSigner: GatewayRequestSigner;
  /** Optional second transaction authority when the gateway credential is a different key. */
  readonly localSigner?: GatewayRequestSigner | undefined;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly submissionTimeoutMs?: number;
  readonly waitForConfirmation?: boolean;
  readonly tradingOwnerAddress: string;
  readonly unsignedTransaction: Uint8Array;
  readonly validateBeforeSigning?: () => Promise<void>;
  readonly verifyTransaction: (transaction: Transaction) => void;
}): Promise<SubmittedTransactionResult> {
  const operation = input.operation ?? 'phoenix_fast_deposit';
  const label = operation === 'withdrawal' ? 'The withdrawal'
    : operation === 'phoenix_fast_deposit' ? 'The deposit' : 'The Phoenix transaction';
  const feePayer = new PublicKey(input.feePayerAddress);
  const tradingOwner = new PublicKey(input.tradingOwnerAddress);
  const publicKey = new PublicKey(input.publicSigner.publicKey);
  const localSigner = input.localSigner ?? input.requestSigner;
  const localKey = new PublicKey(localSigner.publicKey);
  const transaction = Transaction.from(input.unsignedTransaction);
  const approval = { expiresAtMs: input.approvalExpiresAtMs, signal: input.signal };
  if (input.publicSigner.externalWallet) assertWalletApprovalCurrent(approval);

  if (!publicKey.equals(feePayer) || !localKey.equals(tradingOwner)) {
    throw new TransactionSigningError('The transaction signers changed.', 'signer_mismatch');
  }
  assertSignerSlots(transaction, feePayer, tradingOwner, false);

  // The review does not have to race a blockhash. Install a fresh one beside the signatures, then let
  // the operation owner reconstruct the reviewed instructions before either authority signs.
  const [latest] = await Promise.all([
    signedSolanaRpc<{ readonly value: { readonly blockhash: string; readonly lastValidBlockHeight: number } }>({
      method: 'getLatestBlockhash',
      params: [{ commitment: 'confirmed' }],
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
    input.validateBeforeSigning?.(),
  ]);
  transaction.recentBlockhash = latest.value.blockhash;
  input.verifyTransaction(transaction);

  const unsigned = transaction.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  const reviewedMessage = transaction.serializeMessage();
  if (input.signal?.aborted) throw new Error('Transaction cancelled before signing.');
  const allowGuards = input.guardedFeeLimitLamports !== undefined &&
    input.publicSigner.supportsLighthouseGuards === true;
  const signingTransaction = Transaction.from(unsigned);
  if (input.publicSigner.externalWallet) {
    await assertUnsignedWalletSimulation({
      approval, transactionBase64: base64.encode(unsigned), rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
    });
  }
  const publicSigned = input.publicSigner.externalWallet
    ? await input.publicSigner.signTransaction(signingTransaction, allowGuards, approval)
    : await input.publicSigner.signTransaction(signingTransaction, allowGuards);
  assertSignerSlots(publicSigned, feePayer, tradingOwner, true);
  const returned = publicSigned.compileMessage();
  const guarded = assertReviewedWalletMessage(reviewedMessage, returned, allowGuards);
  input.verifyTransaction(guarded ? transaction : publicSigned);

  const message = returned.serialize();
  const publicSignature = signatureFor(publicSigned, feePayer);
  const localBefore = publicSigned.signatures.find((entry) => entry.publicKey.equals(tradingOwner));
  if (
    publicSignature === null ||
    localBefore?.signature !== null ||
    !ed25519.verify(publicSignature, message, input.publicSigner.publicKey)
  ) {
    throw new TransactionSigningError('The public-wallet signature is invalid.', 'signature_invalid');
  }

  if (input.signal?.aborted) throw new Error('Transaction cancelled before submission.');
  const localSignature = await localSigner.sign(message);
  if (
    localSignature.length !== 64 ||
    !ed25519.verify(localSignature, message, localSigner.publicKey)
  ) {
    throw new TransactionSigningError('The trading-wallet signature is invalid.', 'signature_invalid');
  }
  publicSigned.addSignature(tradingOwner, Buffer.from(localSignature));
  assertSignerSlots(publicSigned, feePayer, tradingOwner, true);
  input.verifyTransaction(guarded ? transaction : publicSigned);

  const expectedSignature = base58.encode(publicSignature);
  const signedTransactionBase64 = base64.encode(publicSigned.serialize({
    requireAllSignatures: true,
    verifySignatures: true,
  }));

  // Run preflight on the exact final bytes, with both real signatures and the fresh blockhash. The plan
  // simulation used the same message shape with signature verification disabled; this closes that last
  // difference before persistence/broadcast and makes signed simulation diagnostics visible.
  await assertSignedTransactionSimulation({
    signedTransactionBase64,
    rpcUrl: input.rpcUrl,
    signer: input.requestSigner,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(guarded && input.guardedFeeLimitLamports !== undefined ? {
      feeLimit: { messageBase64: base64.encode(message), lamports: input.guardedFeeLimitLamports },
    } : {}),
  });

  if (input.publicSigner.externalWallet) assertWalletApprovalCurrent(approval);
  await input.onSigned?.(expectedSignature, signedTransactionBase64, latest.value.lastValidBlockHeight);

  try {
    const submitted = await sendSignedTransaction({
      idempotencyKey: input.idempotencyKey,
      requestSigner: input.requestSigner,
      rpcUrl: input.rpcUrl,
      signedTransactionBase64,
      ...(input.submissionTimeoutMs === undefined ? {} : { timeoutMs: input.submissionTimeoutMs }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (submitted !== expectedSignature) {
      return { signature: expectedSignature, status: 'unknown' };
    }
  } catch (cause) {
    if (cause instanceof SolanaRpcError) {
      if (cause.code.startsWith('rpc_-')) {
        console.error('[Perpal transaction submission]', JSON.stringify({
          code: cause.code,
          event: 'preflight_rejected',
          operation,
        }));
        await input.onSubmissionRejected?.();
        throw new TransactionSigningError(
          'Solana rejected the transaction before submission.',
          'submission_rejected',
        );
      }
      return { signature: expectedSignature, status: 'unknown' };
    }
    throw cause;
  }

  return {
    signature: expectedSignature,
    status: input.waitForConfirmation === false ? 'submitted' : await confirmSignature({
      fastConfirmation: operation === 'withdrawal' || operation === 'phoenix_order' || operation === 'phoenix_release',
      ...(input.confirmationWindowMs === undefined ? {} : { confirmationWindowMs: input.confirmationWindowMs }),
      failureMessage: `${label} failed on-chain.`,
      operation: operation === 'withdrawal' ? 'wallet_withdrawal' : operation,
      ...(operation === 'phoenix_fast_deposit' ? { instructionNames: FAST_DEPOSIT_INSTRUCTION_NAMES } : {}),
      rpcUrl: input.rpcUrl,
      signature: expectedSignature,
      signer: input.requestSigner,
      ...(input.onConfirmedSlot === undefined ? {} : { onConfirmedSlot: input.onConfirmedSlot }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
  };
}

/** Revalidates and rebroadcasts the exact fully signed bytes saved before the first submission. */
export async function submitSignedMultiAuthorityLegacyTransaction(input: {
  readonly expectedSignature: string;
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly requestSigner: GatewayRequestSigner;
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly waitForConfirmation?: boolean;
}): Promise<SubmittedTransactionResult> {
  const transaction = Transaction.from(base64.decode(input.signedTransactionBase64));
  const tradingOwner = new PublicKey(input.owner);
  const feePayer = transaction.feePayer;
  if (feePayer === undefined || !new PublicKey(input.requestSigner.publicKey).equals(tradingOwner)) {
    throw new TransactionSigningError('The stored transaction is invalid.', 'signature_invalid');
  }
  assertSignerSlots(transaction, feePayer, tradingOwner, true);

  const message = transaction.serializeMessage();
  const feePayerSignature = signatureFor(transaction, feePayer);
  const ownerSignature = signatureFor(transaction, tradingOwner);
  if (
    feePayerSignature === null ||
    ownerSignature === null ||
    base58.encode(feePayerSignature) !== input.expectedSignature ||
    !ed25519.verify(feePayerSignature, message, feePayer.toBytes()) ||
    !ed25519.verify(ownerSignature, message, tradingOwner.toBytes())
  ) {
    throw new TransactionSigningError('The stored transaction signatures are invalid.', 'signature_invalid');
  }

  const submitted = await sendSignedTransaction({
    idempotencyKey: input.idempotencyKey,
    requestSigner: input.requestSigner,
    rpcUrl: input.rpcUrl,
    signedTransactionBase64: input.signedTransactionBase64,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  });
  return {
    signature: input.expectedSignature,
    status: submitted === input.expectedSignature
      ? input.waitForConfirmation === false
        ? 'submitted'
        : await confirmSignature({
          failureMessage: 'The transaction failed on-chain.',
          rpcUrl: input.rpcUrl,
          signature: input.expectedSignature,
          signer: input.requestSigner,
        })
      : 'unknown',
  };
}

function assertSignerSlots(
  transaction: Transaction,
  feePayer: PublicKey,
  tradingOwner: PublicKey,
  allowPublicSignature: boolean,
): void {
  const [first, second] = transaction.signatures;
  if (
    transaction.recentBlockhash === undefined ||
    !transaction.feePayer?.equals(feePayer) ||
    transaction.signatures.length !== 2 ||
    !first?.publicKey.equals(feePayer) ||
    !second?.publicKey.equals(tradingOwner) ||
    (!allowPublicSignature && transaction.signatures.some((entry) => entry.signature !== null))
  ) {
    throw new TransactionSigningError('The transaction requested unexpected signers.', 'signer_mismatch');
  }
}

function signatureFor(transaction: Transaction, key: PublicKey): Uint8Array | null {
  const signature = transaction.signatures.find((entry) => entry.publicKey.equals(key))?.signature;
  return signature === undefined ? null : signature;
}

function sendSignedTransaction(input: {
  readonly idempotencyKey: string;
  readonly requestSigner: GatewayRequestSigner;
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<string> {
  return signedSolanaRpc<string>({
    method: 'sendTransaction',
    params: [
      input.signedTransactionBase64,
      {
        encoding: 'base64',
        maxRetries: SEND_TRANSACTION_MAX_RETRIES,
        preflightCommitment: 'confirmed',
        // The exact fully signed bytes were simulated with signature verification immediately before
        // persistence. Repeating provider preflight here added another full RPC simulation before
        // broadcast; send immediately and let the bounded provider retries carry the verified bytes.
        skipPreflight: true,
      },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.requestSigner,
    idempotencyKey: input.idempotencyKey,
    timeoutMs: input.timeoutMs ?? 12_000,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}
