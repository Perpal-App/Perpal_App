import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { Buffer } from 'buffer';
import { PublicKey, Transaction } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  logTradeTiming,
  type TradeTimingContext,
} from '@/integrations/observability/tradeTiming';
import {
  signedSolanaRpc,
  SolanaRpcError,
} from '@/integrations/api/signedSolanaRpc';
import { assertReviewedWalletMessage, assertWalletApprovalCurrent, type WalletTransactionAuthority } from '@/integrations/solana/reviewedWalletMessage';
import { assertSignedTransactionSimulation, assertUnsignedWalletSimulation, hasFreshTransactionPreflight } from '@/integrations/solana/simulateSignedTransaction';
import {
  confirmSignature,
  SEND_TRANSACTION_MAX_RETRIES,
  type SubmittedTransactionResult,
} from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

// Re-exported from the modules that now own them, so the six files importing these from here are
// unaffected by the split. The confirmation loop moved out because the versioned path had a second copy
// of it that had already drifted, and a loop that decides whether money moved should not exist twice.
export {
  readSubmittedTransactionStatus,
  type SubmittedTransactionResult,
  type SubmittedTransactionStatus,
} from '@/integrations/solana/transactionConfirmation';
export { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

/** Transaction authority is separate from the signer that authenticates gateway RPC calls. */
export type LegacyTransactionAuthority = WalletTransactionAuthority<Transaction>;

export { hasFreshTransactionPreflight } from '@/integrations/solana/simulateSignedTransaction';

export async function signAndSubmitLegacyTransaction(input: {
  readonly approvalExpiresAtMs?: number;
  readonly guardedFeeLimitLamports?: bigint;
  readonly fastConfirmation?: true;
  readonly confirmationWindowMs?: number;
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
  readonly transactionAuthority?: LegacyTransactionAuthority;
  readonly unsignedTransaction: Uint8Array;
  readonly onSigned?: (
    signature: string,
    signedTransactionBase64: string,
  ) => Promise<void>;
  readonly onSubmissionRejected?: () => Promise<void>;
  readonly onConfirmedSlot?: (slot: number) => void;
  /** Null delegates rebroadcast to the node for the transaction's full blockhash lifetime. */
  readonly providerMaxRetries?: number | null;
  /**
   * Replaces the reviewed transaction's old blockhash immediately before its authority signs.
   *
   * The instructions do not change, and `verifyTransaction` runs after replacement. Direct withdrawals
   * use this because their review intentionally separates inspection from signing; the blockhash should
   * not have to survive however long that inspection takes.
   */
  readonly refreshBlockhashBeforeSigning?: boolean;
  readonly signal?: AbortSignal;
  readonly submissionTimeoutMs?: number;
  readonly waitForConfirmation?: boolean;
  /** Simulate the exact signed message here so the broadcast node can skip duplicate preflight. */
  readonly skipBroadcastPreflight?: true;
  /** Monotonic start time of a successful preflight of these exact unsigned bytes. */
  readonly verifiedUnsignedAtMs?: number;
  readonly tradeTiming?: TradeTimingContext;
  readonly validateBeforeSigning?: () => Promise<void>;
  /** Independently verifies the final message, including after a blockhash refresh. */
  readonly verifyTransaction?: (transaction: Transaction) => void;
}): Promise<SubmittedTransactionResult> {
  const owner = new PublicKey(input.owner);
  const authority = input.transactionAuthority ?? localAuthority(input.signer);
  const approval = { expiresAtMs: input.approvalExpiresAtMs, signal: input.signal };
  if (authority.externalWallet) assertWalletApprovalCurrent(approval);

  if (!new PublicKey(authority.publicKey).equals(owner)) {
    throw new TransactionSigningError(
      'The active wallet does not match the transaction authority.',
      'signer_mismatch',
    );
  }

  const transaction = Transaction.from(input.unsignedTransaction);

  if (
    !transaction.feePayer?.equals(owner) ||
    transaction.recentBlockhash === undefined ||
    transaction.signatures.some(
      (entry) =>
        entry.signature !== null && entry.signature.some((byte) => byte !== 0),
    )
  ) {
    throw new TransactionSigningError(
      'The unsigned transaction is not safe to sign.',
      'transaction_invalid',
    );
  }

  const rpc = {
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.tradeTiming?.traceId === undefined ? {} : { traceId: input.tradeTiming.traceId }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  };
  const blockhash = transaction.recentBlockhash;
  const hasFreshPreflight = () => input.verifiedUnsignedAtMs !== undefined &&
    input.refreshBlockhashBeforeSigning !== true && hasFreshTransactionPreflight(input.verifiedUnsignedAtMs);
  const blockhashCheck = hasFreshPreflight() || (authority.externalWallet && !input.refreshBlockhashBeforeSigning)
    ? Promise.resolve(blockhash)
    : input.refreshBlockhashBeforeSigning === true
    ? signedSolanaRpc<{ readonly value: { readonly blockhash: string } }>({
        ...rpc, method: 'getLatestBlockhash', params: [{ commitment: 'confirmed' }],
      }).then((latest) => latest.value.blockhash)
    : signedSolanaRpc<{ readonly value: boolean }>({
        ...rpc, method: 'isBlockhashValid', params: [blockhash, { commitment: 'confirmed' }],
      }).then(({ value }) => value === true ? blockhash : null);
  const [checkedBlockhash] = await Promise.all([blockhashCheck, input.validateBeforeSigning?.()]);
  if (checkedBlockhash === null) {
    throw new TransactionSigningError(
      'The transaction expired. Prepare it again.',
      'blockhash_expired',
    );
  }
  transaction.recentBlockhash = checkedBlockhash;

  // The operation owner knows the intent; this signer boundary knows only bytes. Run its decoder on the
  // exact transaction about to be signed, after the only mutation this boundary is allowed to make.
  input.verifyTransaction?.(transaction);
  const refreshedUnsigned = transaction.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  });
  const message = transaction.serializeMessage();
  if (input.signal?.aborted) throw new Error('Transaction cancelled before signing.');
  if (authority.externalWallet && !hasFreshPreflight()) {
    await assertUnsignedWalletSimulation({ ...rpc, transactionBase64: base64.encode(refreshedUnsigned), approval });
  }
  const walletSignStartedAtMs = performance.now();
  const allowGuards = input.guardedFeeLimitLamports !== undefined && authority.supportsLighthouseGuards === true;
  let signed: Transaction;
  let walletSignOutcome: 'ok' | 'error' = 'error';
  try {
    const signingTransaction = Transaction.from(refreshedUnsigned);
    signed = authority.externalWallet
      ? await authority.signTransaction(signingTransaction, allowGuards, approval)
      : await authority.signTransaction(signingTransaction, allowGuards);
    walletSignOutcome = 'ok';
  } finally {
    if (input.tradeTiming !== undefined) {
      logTradeTiming(input.tradeTiming, 'wallet_sign', walletSignStartedAtMs, walletSignOutcome);
    }
  }
  const signedAtMs = performance.now();
  const returned = signed.compileMessage();
  const guarded = assertReviewedWalletMessage(message, returned, allowGuards);
  const ownerSignature = signed.signatures.find((entry) => entry.publicKey.equals(owner));
  const signature = ownerSignature?.signature;

  if (
    !signed.feePayer?.equals(owner) ||
    signed.signatures.length !== 1 ||
    signature === null ||
    signature === undefined ||
    signature.length !== 64 ||
    !ed25519.verify(signature, returned.serialize(), authority.publicKey)
  ) {
    throw new TransactionSigningError(
      'The wallet returned an invalid transaction signature.',
      'signature_invalid',
    );
  }

  const expectedSignature = base58.encode(signature);
  const signedTransactionBase64 = base64.encode(
    signed.serialize({ requireAllSignatures: true, verifySignatures: true }),
  );
  if (input.signal?.aborted) throw new Error('Transaction cancelled before submission.');
  if (guarded || (input.skipBroadcastPreflight === true && !hasFreshPreflight())) {
    const started = performance.now();
    let outcome: 'ok' | 'error' = 'error';
    try {
      await assertSignedTransactionSimulation({
        ...rpc, signedTransactionBase64, timeoutMs: 5_000,
        ...(input.guardedFeeLimitLamports === undefined ? {} : {
          feeLimit: { messageBase64: base64.encode(returned.serialize()), lamports: input.guardedFeeLimitLamports },
        }),
      });
      outcome = 'ok';
    } finally {
      if (input.tradeTiming !== undefined) logTradeTiming(input.tradeTiming, 'signed_preflight', started, outcome);
    }
  }
  if (input.signal?.aborted) throw new Error('Transaction cancelled before submission.');
  if (authority.externalWallet) assertWalletApprovalCurrent(approval);
  await input.onSigned?.(expectedSignature, signedTransactionBase64);
  const submissionStartedAtMs = performance.now();
  if (input.tradeTiming !== undefined) {
    logTradeTiming(input.tradeTiming, 'signed_to_broadcast', signedAtMs, 'ok');
    logTradeTiming(
      input.tradeTiming,
      'intent_to_submission',
      input.tradeTiming.intentStartedAtMs,
      'ok',
    );
  }

  try {
    const submittedSignature = await signedSolanaRpc<string>({
      method: 'sendTransaction',
      params: [
        signedTransactionBase64,
        {
          encoding: 'base64',
          ...providerRetryOptions(input.providerMaxRetries),
          preflightCommitment: 'confirmed',
          skipPreflight: input.skipBroadcastPreflight === true,
        },
      ],
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      idempotencyKey: input.idempotencyKey,
      ...(input.tradeTiming?.traceId === undefined ? {} : { traceId: input.tradeTiming.traceId }),
      timeoutMs: input.submissionTimeoutMs ?? 12_000,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });

    if (submittedSignature !== expectedSignature) {
      if (input.tradeTiming !== undefined) {
        logTradeTiming(
          input.tradeTiming,
          'submission_to_acknowledgement',
          submissionStartedAtMs,
          'unknown',
        );
      }
      return { signature: expectedSignature, status: 'unknown' };
    }
    if (input.tradeTiming !== undefined) {
      logTradeTiming(
        input.tradeTiming,
        'submission_to_acknowledgement',
        submissionStartedAtMs,
        'ok',
      );
    }
  } catch (cause) {
    if (cause instanceof SolanaRpcError) {
      if (cause.code.startsWith('rpc_-') && input.skipBroadcastPreflight !== true) {
        await input.onSubmissionRejected?.();
        throw new TransactionSigningError(
          'Solana rejected the signed transaction before submission.',
          'submission_rejected',
        );
      }
      if (input.tradeTiming !== undefined) {
        logTradeTiming(
          input.tradeTiming,
          'submission_to_acknowledgement',
          submissionStartedAtMs,
          'unknown',
        );
      }
      return { signature: expectedSignature, status: 'unknown' };
    }

    if (input.tradeTiming !== undefined) {
      logTradeTiming(
        input.tradeTiming,
        'submission_to_acknowledgement',
        submissionStartedAtMs,
        'error',
      );
    }

    throw cause;
  }

  const acknowledgedAtMs = performance.now();
  if (input.waitForConfirmation === false) return { signature: expectedSignature, status: 'submitted' };
  const status = await confirmSignature({
    fastConfirmation: input.fastConfirmation === true,
    failureMessage: 'The transaction failed on-chain.',
    rpcUrl: input.rpcUrl,
    signature: expectedSignature,
    signer: input.signer,
    ...(input.tradeTiming?.traceId === undefined ? {} : { traceId: input.tradeTiming.traceId }),
    ...(input.onConfirmedSlot === undefined ? {} : { onConfirmedSlot: input.onConfirmedSlot }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.confirmationWindowMs === undefined ? {} : { confirmationWindowMs: input.confirmationWindowMs }),
  });
  if (input.tradeTiming !== undefined) {
    logTradeTiming(input.tradeTiming, 'acknowledgement_to_confirmation', acknowledgedAtMs,
      status === 'confirmed' ? 'ok' : 'unknown');
  }
  return { signature: expectedSignature, status };
}

export async function submitSignedLegacyTransaction(input: {
  readonly expectedSignature: string;
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly providerMaxRetries?: number | null;
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly skipBroadcastPreflight?: true;
  readonly timeoutMs?: number;
  /** Recovery owners already poll status; false avoids nesting a 20-second confirmation loop. */
  readonly waitForConfirmation?: boolean;
}): Promise<SubmittedTransactionResult> {
  const transaction = Transaction.from(base64.decode(input.signedTransactionBase64));
  const owner = new PublicKey(input.owner);
  const ownerSignature = transaction.signatures.find((entry) => entry.publicKey.equals(owner));

  if (
    !transaction.feePayer?.equals(owner) ||
    transaction.recentBlockhash === undefined ||
    transaction.signatures.length !== 1 ||
    ownerSignature?.signature === null ||
    ownerSignature?.signature === undefined ||
    base58.encode(ownerSignature.signature) !== input.expectedSignature ||
    !ed25519.verify(
      ownerSignature.signature,
      transaction.serializeMessage(),
      owner.toBytes(),
    )
  ) {
    throw new TransactionSigningError(
      'The stored trade preparation transaction is invalid.',
      'signature_invalid',
    );
  }

  const submitted = await signedSolanaRpc<string>({
    method: 'sendTransaction',
    params: [
      input.signedTransactionBase64,
      {
        encoding: 'base64',
        ...providerRetryOptions(input.providerMaxRetries),
        preflightCommitment: 'confirmed',
        skipPreflight: input.skipBroadcastPreflight === true,
      },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    idempotencyKey: input.idempotencyKey,
    timeoutMs: input.timeoutMs ?? 12_000,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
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
          signer: input.signer,
        })
      : 'unknown',
  };
}

function providerRetryOptions(maxRetries: number | null | undefined) {
  return maxRetries === null ? {} : { maxRetries: maxRetries ?? SEND_TRANSACTION_MAX_RETRIES };
}

function localAuthority(signer: GatewayRequestSigner): LegacyTransactionAuthority {
  return {
    publicKey: signer.publicKey,
    signTransaction: async (transaction) => {
      const message = transaction.serializeMessage();
      const signature = await signer.sign(message);
      if (signature.length !== 64 || !ed25519.verify(signature, message, signer.publicKey)) {
        throw new TransactionSigningError(
          'The wallet returned an invalid transaction signature.',
          'signature_invalid',
        );
      }
      transaction.addSignature(new PublicKey(signer.publicKey), Buffer.from(signature));
      return transaction;
    },
  };
}

export async function storedLegacyTransactionIsCurrent(input: {
  readonly rpcUrl: string;
  readonly signedTransactionBase64: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly timeoutMs?: number;
}): Promise<boolean> {
  const transaction = Transaction.from(base64.decode(input.signedTransactionBase64));
  if (transaction.recentBlockhash === undefined) return false;
  const result = await signedSolanaRpc<{ readonly value: boolean }>({
    method: 'isBlockhashValid',
    params: [transaction.recentBlockhash, { commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  });
  return result.value;
}
