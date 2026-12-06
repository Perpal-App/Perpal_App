import * as Crypto from 'expo-crypto';
import { Buffer } from 'buffer';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  NATIVE_MINT,
} from '@solana/spl-token';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import {
  signAndSubmitLegacyTransaction,
  TransactionSigningError,
  type LegacyTransactionAuthority,
  type SubmittedTransactionResult,
} from '@/integrations/solana/signedLegacyTransaction';
import {
  signAndSubmitMultiAuthorityLegacyTransaction,
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import {
  latestBlockhash,
  minimumRent,
  publicKey,
  readAccount,
  readSolBalance,
  readTokenBalance,
  readWithdrawalTokenDetails,
  simulate,
  transactionFee,
  type WithdrawalRpcInput,
} from '@/integrations/solana/directWithdrawalRpc';
import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';
import { directWithdrawalRecipient } from '@/integrations/solana/directWithdrawalRecipient';
import { resolveNativeWithdrawalAmount } from '@/integrations/solana/nativeWithdrawalAmount';

export { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';

/**
 * How long a prepared preview may be signed against.
 *
 * A freshness bound on the quote: the fee, the rent and the balances in the plan were all read at one
 * moment, and past this they are worth re-reading rather than signing. It is deliberately shorter than
 * the blockhash's own 150-slot life, so there is room for the submission round trips inside it.
 */
const PLAN_LIFETIME_MS = 45_000;

/**
 * How long the pending-submission record outlives its signature before it is abandoned as untrackable.
 *
 * Measured from signing, which is the distinction that matters. The record used to inherit
 * `plan.expiresAtMs` — the preview's deadline, counted from before the reader had seen the review — so a
 * transaction was routinely signed and submitted with its record already expired, and recovery would
 * delete it and report the transfer gone. This clock starts when there is something to track.
 *
 * It is only a backstop. `reconcilePendingTradeAction` settles a stored transaction by reading its
 * signature status and its blockhash, both of which answer sooner and answer definitively; this bounds
 * the case where neither can be asked.
 */
const SUBMISSION_RECORD_LIFETIME_MS = 120_000;

export type DirectWithdrawalPlan = {
  readonly amountBaseUnits: bigint;
  readonly destinationAddress: string;
  readonly destinationTokenAccount: string | null;
  readonly decimals: number;
  readonly expiresAtMs: number;
  readonly feeLamports: bigint;
  readonly feePayer: string;
  readonly idempotencyKey: string;
  readonly kind: 'native' | 'spl';
  readonly mint: string;
  readonly nativeAmountIsMax?: boolean;
  readonly owner: string;
  readonly rentLamports: bigint;
  readonly sourceTokenAccounts: readonly {
    readonly address: string;
    readonly amountBaseUnits: bigint;
  }[];
  readonly symbol: string;
  readonly tokenAccountRentLamports: bigint;
  readonly tokenProgramId: string | null;
  readonly unsignedTransaction: Uint8Array;
};

export async function prepareDirectWithdrawal(input: {
  readonly amountBaseUnits: bigint | 'max';
  readonly decimals: number;
  readonly destinationAddress: string;
  readonly feePayerAddress?: string;
  readonly kind: 'native' | 'spl';
  readonly mint: string;
  readonly owner: string;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly symbol: string;
  readonly transactionAuthorityPublicKey?: Uint8Array;
}): Promise<DirectWithdrawalPlan> {
  const owner = publicKey(input.owner, 'Source wallet');
  const destination = directWithdrawalRecipient(owner, input.destinationAddress);
  const feePayer = publicKey(input.feePayerAddress ?? input.owner, 'Fee payer');
  if (input.amountBaseUnits !== 'max' && input.amountBaseUnits <= 0n) {
    throw new DirectWithdrawalError('Enter an amount above zero.', 'amount_invalid');
  }
  if (!new PublicKey(input.transactionAuthorityPublicKey ?? input.signer.publicKey).equals(owner)) {
    throw new DirectWithdrawalError('Wallet changed. Reopen Send.', 'signer_mismatch');
  }
  if (!feePayer.equals(owner) && (input.kind !== 'spl' || input.transactionAuthorityPublicKey !== undefined)) {
    throw new DirectWithdrawalError('Fee payer unavailable.', 'fee_payer_invalid');
  }

  const mint = input.kind === 'spl' ? publicKey(input.mint, 'Token mint') : null;
  const [blockhash, solBalance, nativeRentMinimum, tokenDetails] = await Promise.all([
    latestBlockhash(input),
    readSolBalance(feePayer.toBase58(), input),
    mint === null ? minimumRent(0, input) : null,
    mint === null ? null : readWithdrawalTokenDetails({ ...input, mint, owner, destination }),
  ]);
  const transaction = new Transaction({ feePayer, recentBlockhash: blockhash });
  let amountBaseUnits = input.amountBaseUnits === 'max'
    ? solBalance
    : input.amountBaseUnits;
  let destinationTokenAccount: string | null = null;
  let rentLamports = 0n;
  let sourceTokenAccounts: DirectWithdrawalPlan['sourceTokenAccounts'] = [];
  let tokenAccountRentLamports = 0n;
  let tokenProgramId: string | null = null;

  if (mint === null || tokenDetails === null) {
    if (input.mint !== NATIVE_MINT.toBase58() || input.decimals !== 9) {
      throw new DirectWithdrawalError('SOL send details invalid.', 'plan_invalid');
    }
    transaction.add(SystemProgram.transfer({
      fromPubkey: owner,
      lamports: amountBaseUnits,
      toPubkey: destination,
    }));
  } else {
    const { accountRent, destinationAccount, ownedAccounts, programId, targetAccount } = tokenDetails;
    tokenProgramId = programId.toBase58();
    const usableAccounts = ownedAccounts.filter((account) => account.amount > 0n);
    if (usableAccounts.some(
      (account) => account.programId !== tokenProgramId || account.decimals !== input.decimals,
    )) {
      throw new DirectWithdrawalError('Token account changed.', 'balance_invalid');
    }
    const sourceBalance = usableAccounts.reduce((total, account) => total + account.amount, 0n);
    if (sourceBalance === 0n) {
      throw new DirectWithdrawalError(`No ${input.symbol} in this wallet.`, 'balance_invalid');
    }
    if (targetAccount !== null && targetAccount.owner !== tokenProgramId) {
      throw new DirectWithdrawalError('Destination account invalid.', 'destination_invalid');
    }
    if (input.amountBaseUnits === 'max') amountBaseUnits = sourceBalance;
    if (
      amountBaseUnits <= 0n ||
      sourceBalance < amountBaseUnits
    ) {
      throw new DirectWithdrawalError(
        `Not enough ${input.symbol}.`,
        'insufficient_token',
      );
    }

    tokenAccountRentLamports = accountRent;
    rentLamports = targetAccount === null ? accountRent : 0n;
    sourceTokenAccounts = allocateTokenSources(usableAccounts, amountBaseUnits);
    destinationTokenAccount = destinationAccount.toBase58();
    transaction.add(createAssociatedTokenAccountIdempotentInstruction(
      feePayer,
      destinationAccount,
      destination,
      mint,
      programId,
    ));
    for (const source of sourceTokenAccounts) {
      transaction.add(createTransferCheckedInstruction(
        new PublicKey(source.address),
        mint,
        destinationAccount,
        owner,
        source.amountBaseUnits,
        input.decimals,
        [],
        programId,
      ));
    }
  }

  const fee = transactionFee(transaction, input);
  // Native Max changes the message after the fee is known. Other sends can preview in parallel.
  const preview = input.kind === 'native' && input.amountBaseUnits === 'max' ? null
    : simulate(transaction, input).then(() => null, (error: unknown) => ({ error }));
  const feeLamports = await fee;
  if (nativeRentMinimum !== null) {
    amountBaseUnits = resolveNativeWithdrawalAmount({
      amount: input.amountBaseUnits,
      balanceLamports: solBalance,
      feeLamports,
      rentMinimumLamports: nativeRentMinimum,
    });
    if (input.amountBaseUnits === 'max') {
      transaction.instructions[0] = SystemProgram.transfer({
        fromPubkey: owner,
        lamports: amountBaseUnits,
        toPubkey: destination,
      });
    }
  }
  const requiredSolLamports = feeLamports + rentLamports +
    (input.kind === 'native' ? amountBaseUnits : 0n);
  if (solBalance < requiredSolLamports) {
    // Kept short because this surfaces as a toast, which gives a message two short lines before it
    // ellipsizes — and the tail is where the reader is told what is short.
    throw new DirectWithdrawalError(
      input.kind === 'native'
        ? 'Not enough SOL with the fee.'
        : 'Add SOL for the fee.',
      'insufficient_sol',
    );
  }

  if (preview === null) {
    await simulate(transaction, input);
  } else {
    const failure = await preview;
    if (failure !== null) throw failure.error;
  }
  return {
    amountBaseUnits,
    destinationAddress: destination.toBase58(),
    destinationTokenAccount,
    decimals: input.decimals,
    expiresAtMs: Date.now() + PLAN_LIFETIME_MS,
    feeLamports,
    feePayer: feePayer.toBase58(),
    idempotencyKey: Crypto.randomUUID(),
    kind: input.kind,
    mint: input.mint,
    ...(input.kind === 'native' && input.amountBaseUnits === 'max' ? { nativeAmountIsMax: true } : {}),
    owner: owner.toBase58(),
    rentLamports,
    sourceTokenAccounts,
    symbol: input.symbol,
    tokenAccountRentLamports,
    tokenProgramId,
    unsignedTransaction: serializeWithdrawal(transaction, sourceTokenAccounts.length > 1),
  };
}

function serializeWithdrawal(transaction: Transaction, splitAcrossAccounts: boolean): Uint8Array {
  try {
    return transaction.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
  } catch {
    throw new DirectWithdrawalError(
      splitAcrossAccounts
        ? 'Too many token accounts.'
        : 'Couldn’t prepare the send.',
      splitAcrossAccounts ? 'transaction_too_large' : 'transaction_invalid',
    );
  }
}

export async function submitDirectWithdrawal(input: {
  readonly feePayerAuthority?: PublicMultiAuthorityLegacySigner;
  readonly plan: DirectWithdrawalPlan;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
  readonly transactionAuthority?: LegacyTransactionAuthority;
}): Promise<SubmittedTransactionResult> {
  if (Date.now() >= input.plan.expiresAtMs) {
    throw new DirectWithdrawalError('Review expired. Try again.', 'plan_expired');
  }
  assertReviewedTransaction(input.plan);
  const separateFeePayer = input.plan.feePayer !== input.plan.owner;
  if (
    separateFeePayer !== (input.feePayerAuthority !== undefined) ||
    (separateFeePayer && input.transactionAuthority !== undefined)
  ) {
    throw new DirectWithdrawalError('Signers changed. Try again.', 'signer_mismatch');
  }

  try {
    const submission = {
      idempotencyKey: input.plan.idempotencyKey,
      onSigned: (signature: string, signedTransactionBase64: string) => writePendingTradeAction({
        amountBaseUnits: input.plan.amountBaseUnits.toString(),
        expiresAtMs: Date.now() + SUBMISSION_RECORD_LIFETIME_MS,
        idempotencyKey: input.plan.idempotencyKey,
        kind: separateFeePayer ? 'withdraw-with-fee-payer' : 'withdraw',
        owner: input.plan.owner,
        provider: 'wallet-withdrawal',
        signature,
        signedTransactionBase64,
        updatedAtMs: Date.now(),
        version: 1,
      }),
      onSubmissionRejected: () => removePendingTradeAction(
        input.plan.owner,
        'wallet-withdrawal',
      ),
      rpcUrl: input.rpcUrl,
      unsignedTransaction: input.plan.unsignedTransaction,
      validateBeforeSigning: () => verifyWithdrawalBalances(input.plan, input),
      verifyTransaction: (transaction: Transaction) => assertReviewedTransaction(input.plan, transaction),
    };
    const result = input.feePayerAuthority === undefined
      ? await signAndSubmitLegacyTransaction({
          ...submission,
          fastConfirmation: true,
          owner: input.plan.owner,
          // Keep the reviewed blockhash for native SOL so the quoted fee stays bound to the amount.
          refreshBlockhashBeforeSigning: input.plan.kind !== 'native',
          signer: input.signer,
          ...(input.transactionAuthority === undefined ? {} : { transactionAuthority: input.transactionAuthority }),
        })
      : await signAndSubmitMultiAuthorityLegacyTransaction({
          ...submission,
          feePayerAddress: input.plan.feePayer,
          operation: 'withdrawal',
          publicSigner: input.feePayerAuthority,
          requestSigner: input.signer,
          tradingOwnerAddress: input.plan.owner,
        });
    if (result.status === 'confirmed') {
      await removePendingTradeAction(input.plan.owner, 'wallet-withdrawal');
    }
    return result;
  } catch (cause) {
    if (cause instanceof TransactionSigningError && (
      cause.code === 'transaction_failed' || cause.code === 'submission_rejected'
    )) {
      await removePendingTradeAction(input.plan.owner, 'wallet-withdrawal');
    }
    throw cause;
  }
}

async function verifyWithdrawalBalances(
  plan: DirectWithdrawalPlan,
  input: WithdrawalRpcInput,
): Promise<void> {
  const [destination, solBalance, tokenBalances, nativeRentMinimum] = await Promise.all([
    plan.destinationTokenAccount === null ? null : readAccount(plan.destinationTokenAccount, input),
    readSolBalance(plan.feePayer, input),
    Promise.all(plan.sourceTokenAccounts.map((source) => readTokenBalance(source.address, input))),
    plan.kind === 'native' ? minimumRent(0, input) : null,
  ]);
  const currentRent = plan.destinationTokenAccount !== null && destination === null
    ? plan.tokenAccountRentLamports : 0n;
  if (currentRent > plan.rentLamports) {
    throw new DirectWithdrawalError('Rent changed. Try again.', 'balance_changed');
  }
  const requiredSol = plan.feeLamports + currentRent + (plan.kind === 'native' ? plan.amountBaseUnits : 0n);
  if (solBalance < requiredSol || (plan.nativeAmountIsMax && solBalance !== requiredSol)) {
    throw new DirectWithdrawalError('SOL balance changed.', 'balance_changed');
  }
  if (nativeRentMinimum !== null) {
    resolveNativeWithdrawalAmount({
      amount: plan.amountBaseUnits,
      balanceLamports: solBalance,
      feeLamports: plan.feeLamports,
      rentMinimumLamports: nativeRentMinimum,
    });
  }
  if (tokenBalances.some((balance, index) => (
    balance.amount < plan.sourceTokenAccounts[index]!.amountBaseUnits || balance.decimals !== plan.decimals
  ))) {
    throw new DirectWithdrawalError(`${plan.symbol} balance changed.`, 'balance_changed');
  }
}

function assertReviewedTransaction(
  plan: DirectWithdrawalPlan,
  transaction?: Transaction,
): void {
  const actual = transaction ?? Transaction.from(plan.unsignedTransaction);
  if (actual.recentBlockhash === undefined) {
    throw new DirectWithdrawalError('Send transaction invalid.', 'transaction_invalid');
  }
  const owner = new PublicKey(plan.owner);
  const feePayer = new PublicKey(plan.feePayer);
  const destination = new PublicKey(plan.destinationAddress);
  const expected = new Transaction({ feePayer, recentBlockhash: actual.recentBlockhash });

  if (plan.kind === 'native') {
    expected.add(SystemProgram.transfer({
      fromPubkey: owner,
      lamports: plan.amountBaseUnits,
      toPubkey: destination,
    }));
  } else {
    if (
      plan.sourceTokenAccounts.length === 0 ||
      plan.destinationTokenAccount === null ||
      plan.tokenProgramId === null
    ) {
      throw new DirectWithdrawalError('Send transaction invalid.', 'transaction_invalid');
    }
    const mint = new PublicKey(plan.mint);
    const programId = new PublicKey(plan.tokenProgramId);
    const destinationAccount = new PublicKey(plan.destinationTokenAccount);
    expected.add(createAssociatedTokenAccountIdempotentInstruction(
      feePayer,
      destinationAccount,
      destination,
      mint,
      programId,
    ));
    for (const source of plan.sourceTokenAccounts) {
      expected.add(createTransferCheckedInstruction(
        new PublicKey(source.address),
        mint,
        destinationAccount,
        owner,
        source.amountBaseUnits,
        plan.decimals,
        [],
        programId,
      ));
    }
  }

  if (!Buffer.from(actual.serializeMessage()).equals(Buffer.from(expected.serializeMessage()))) {
    throw new DirectWithdrawalError(
      'Send changed. Review again.',
      'transaction_mismatch',
    );
  }
}

function allocateTokenSources(
  accounts: readonly { readonly address: string; readonly amount: bigint }[],
  amount: bigint,
): DirectWithdrawalPlan['sourceTokenAccounts'] {
  let remaining = amount;
  const sources: { address: string; amountBaseUnits: bigint }[] = [];
  for (const account of accounts) {
    if (remaining === 0n) break;
    const next = account.amount < remaining ? account.amount : remaining;
    if (next > 0n) sources.push({ address: account.address, amountBaseUnits: next });
    remaining -= next;
  }
  if (remaining !== 0n) {
    throw new DirectWithdrawalError('Token balance changed.', 'balance_changed');
  }
  return sources;
}
