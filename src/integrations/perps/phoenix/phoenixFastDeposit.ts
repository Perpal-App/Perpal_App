import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';
import * as Crypto from 'expo-crypto';

import { parseAmount } from '@/domain/money/amount';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS,
} from '@/integrations/perps/phoenix/phoenixDeposit';
import { preparePhoenixRegistration, submitPhoenixRegistration, type PhoenixRegistration } from './phoenixRegistration';
import { getPhoenixDepositInstructions, phoenixCollateralMint } from './phoenixCollateralInstructions';
import { phoenixBlockhash, phoenixNetworkFee, quotePhoenixTransaction, unsignedBytes, withPhoenixAction } from './phoenixTransactions';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import {
  readNativeSolBalance,
  readSwapTokenAccount,
  readTokenAccountRent,
} from '@/integrations/solana/stablecoinSwapBalances';
import {
  signAndSubmitMultiAuthorityLegacyTransaction,
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';
import type { SubmittedTransactionResult } from '@/integrations/solana/transactionConfirmation';

const PLAN_LIFETIME_MS = 45_000;
const USDC_DECIMALS = 6;
const U64_MAX = 0xffff_ffff_ffff_ffffn;

export type FastPhoenixDepositPlan = {
  readonly apiOrigin: string;
  readonly registration: PhoenixRegistration | null;
  readonly amountBaseUnits: bigint;
  readonly centralState: string;
  readonly expiresAtMs: number;
  readonly feeLamports: bigint;
  readonly idempotencyKey: string;
  readonly mint: string;
  readonly phoenixBalanceBeforeBaseUnits: bigint;
  readonly programId: string;
  /** Exact public-wallet USDC moved by the first instruction. */
  readonly publicTransferBaseUnits: bigint;
  readonly publicSolLamports: bigint;
  readonly publicUsdcBaseUnits: bigint;
  readonly publicWalletAddress: string;
  readonly rentLamports: bigint;
  /** Existing T-account USDC explicitly included in the reviewed Phoenix deposit. */
  readonly stagedUsdcBaseUnits: bigint;
  readonly tradingTokenAccountExists: boolean;
  readonly collateralTokenAccountExists: boolean;
  readonly tradingWalletAddress: string;
  readonly unsignedTransaction: Uint8Array;
  readonly vault: string;
};

export class FastPhoenixDepositError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'FastPhoenixDepositError';
  }
}

/**
 * Builds one atomic, linkable M → T → Phoenix transaction.
 *
 * T remains the Phoenix owner because the supported deposit instruction derives its source ATA from
 * that owner. Putting the transfer and deposit in one transaction removes the separately finalized
 * intermediary balance: Solana commits ATA creation, transfer, and Phoenix credit together or rolls all
 * three back. It does not provide privacy—the same transaction publicly links both wallets and amount.
 */
export async function prepareFastPhoenixDeposit(input: {
  readonly amountBaseUnits: bigint;
  readonly apiOrigin: string;
  readonly centralState: string;
  readonly mint: string;
  readonly programId: string;
  readonly publicWalletAddress: string;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly tradingWalletAddress: string;
  readonly vault: string;
}): Promise<FastPhoenixDepositPlan> {
  if (input.amountBaseUnits <= 0n || input.amountBaseUnits > U64_MAX) {
    throw new FastPhoenixDepositError('Enter a valid USDC top-up.', 'amount_invalid');
  }

  const publicWallet = key(input.publicWalletAddress, 'Main wallet');
  const tradingWallet = key(input.tradingWalletAddress, 'Trading wallet');
  key(input.mint, 'USDC mint');
  if (
    publicWallet.equals(tradingWallet) ||
    !tradingWallet.equals(new PublicKey(input.signer.publicKey))
  ) {
    throw new FastPhoenixDepositError('The active funding wallets changed.', 'signer_mismatch');
  }

  const [blockhash, publicToken, tradingToken, publicSolLamports, tokenAccountRent, portfolio, collateralToken] =
    await Promise.all([
      phoenixBlockhash(input),
      readSwapTokenAccount({
        decimals: USDC_DECIMALS,
        mint: input.mint,
        owner: input.publicWalletAddress,
        rpcUrl: input.rpcUrl,
        signer: input.signer,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
      readSwapTokenAccount({
        decimals: USDC_DECIMALS,
        mint: input.mint,
        owner: input.tradingWalletAddress,
        rpcUrl: input.rpcUrl,
        signer: input.signer,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
      readNativeSolBalance({
        owner: input.publicWalletAddress,
        rpcUrl: input.rpcUrl,
        signer: input.signer,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
      readTokenAccountRent({
        rpcUrl: input.rpcUrl,
        signer: input.signer,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
      refreshPhoenixPortfolioSnapshot({
        account: input.tradingWalletAddress,
        apiOrigin: input.apiOrigin,
        forceNetwork: true,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      }),
      phoenixCollateralMint(input.apiOrigin).then((mint) => readSwapTokenAccount({
        ...input,
        decimals: USDC_DECIMALS,
        mint,
        owner: input.tradingWalletAddress,
      })),
    ]);

  const depositAmountBaseUnits = input.amountBaseUnits + tradingToken.amountBaseUnits;
  if (
    depositAmountBaseUnits < PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS ||
    depositAmountBaseUnits > U64_MAX
  ) {
    throw new FastPhoenixDepositError(
      'The top-up and staged USDC must total at least 1 USDC.',
      'amount_below_minimum',
    );
  }

  const intent = {
    apiOrigin: input.apiOrigin,
    amountBaseUnits: depositAmountBaseUnits,
    centralState: input.centralState,
    mint: input.mint,
    programId: input.programId,
    publicTransferBaseUnits: input.amountBaseUnits,
    publicWalletAddress: publicWallet.toBase58(),
    stagedUsdcBaseUnits: tradingToken.amountBaseUnits,
    tradingWalletAddress: tradingWallet.toBase58(),
    vault: input.vault,
  };
  if (!publicToken.exists || publicToken.amountBaseUnits < input.amountBaseUnits) {
    throw new FastPhoenixDepositError(
      'The main wallet has less than the requested USDC.',
      'insufficient_usdc',
    );
  }
  const registration = portfolio.initialized ? null : await preparePhoenixRegistration({
    ...input,
    trader: input.tradingWalletAddress,
    payer: input.publicWalletAddress,
  });
  const transaction = registration === null
    ? buildFastTransaction(intent, blockhash, await depositInstructions(intent))
    : new Transaction({ feePayer: publicWallet, recentBlockhash: blockhash }).add(...registration.instructions);
  const feeLamports = registration?.feeLamports ?? await phoenixNetworkFee(transaction, input);
  const rentLamports = registration?.rentLamports ??
    (tradingToken.exists ? 0n : tokenAccountRent) + (collateralToken.exists ? 0n : tokenAccountRent);

  if (publicSolLamports < feeLamports + rentLamports) {
    throw new FastPhoenixDepositError(
      'The main wallet needs more SOL for the network fee and account rent.',
      'insufficient_sol',
    );
  }

  if (registration === null) await quotePhoenixTransaction(transaction, input);
  const unsignedTransaction = unsignedBytes(transaction);
  return {
    ...intent,
    expiresAtMs: Date.now() + PLAN_LIFETIME_MS,
    feeLamports,
    registration,
    collateralTokenAccountExists: collateralToken.exists,
    idempotencyKey: Crypto.randomUUID(),
    phoenixBalanceBeforeBaseUnits: parseAmount(portfolio.balance, USDC_DECIMALS).baseUnits,
    publicSolLamports,
    publicUsdcBaseUnits: publicToken.amountBaseUnits,
    rentLamports,
    tradingTokenAccountExists: tradingToken.exists,
    unsignedTransaction,
  };
}

/** Rechecks current balances, signs both authority slots, and persists before broadcast. */
export async function submitFastPhoenixDeposit(input: {
  readonly plan: FastPhoenixDepositPlan;
  readonly publicSigner: PublicMultiAuthorityLegacySigner;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
}): Promise<SubmittedTransactionResult> {
  return withPhoenixAction(input.plan.tradingWalletAddress, () => executeFastPhoenixDeposit(input));
}

async function executeFastPhoenixDeposit(
  input: Parameters<typeof submitFastPhoenixDeposit>[0],
): Promise<SubmittedTransactionResult> {
  if (await readPendingTradeAction(input.plan.tradingWalletAddress, 'phoenix') !== null) {
    throw new FastPhoenixDepositError('Your previous Phoenix transaction is still settling.', 'pending');
  }
  if (Date.now() >= input.plan.expiresAtMs) {
    throw new FastPhoenixDepositError('Fast deposit preview expired. Review it again.', 'expired');
  }

  if (input.plan.registration !== null) {
    return submitPhoenixRegistration({
      ...input,
      apiOrigin: input.plan.apiOrigin,
      plan: input.plan.registration,
      expiresAtMs: input.plan.expiresAtMs,
      idempotencyKey: input.plan.idempotencyKey,
      payer: input.plan.publicWalletAddress,
      trader: input.plan.tradingWalletAddress,
    });
  }

  const [publicToken, tradingToken, publicSolLamports, collateralToken] = await Promise.all([
    readSwapTokenAccount({
      decimals: USDC_DECIMALS,
      mint: input.plan.mint,
      owner: input.plan.publicWalletAddress,
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
    readSwapTokenAccount({
      decimals: USDC_DECIMALS,
      mint: input.plan.mint,
      owner: input.plan.tradingWalletAddress,
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
    readNativeSolBalance({
      owner: input.plan.publicWalletAddress,
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
    phoenixCollateralMint(input.plan.apiOrigin).then((mint) => readSwapTokenAccount({
      ...input,
      decimals: USDC_DECIMALS,
      mint,
      owner: input.plan.tradingWalletAddress,
    })),
  ]);
  if (!publicToken.exists || publicToken.amountBaseUnits < input.plan.publicTransferBaseUnits) {
    throw new FastPhoenixDepositError('Public USDC balance changed.', 'balance_changed');
  }
  if (tradingToken.amountBaseUnits !== input.plan.stagedUsdcBaseUnits) {
    throw new FastPhoenixDepositError(
      'The staged USDC balance changed. Review the updated total.',
      'balance_changed',
    );
  }
  if ((input.plan.tradingTokenAccountExists && !tradingToken.exists) ||
      (input.plan.collateralTokenAccountExists && !collateralToken.exists)) {
    // The review showed no rent. Recreating a closed account would charge a cost that was not approved.
    throw new FastPhoenixDepositError('Trading token account changed.', 'balance_changed');
  }
  const currentRent = tradingToken.exists && collateralToken.exists ? 0n : input.plan.rentLamports;
  if (publicSolLamports < input.plan.feeLamports + currentRent) {
    throw new FastPhoenixDepositError('Public SOL balance changed.', 'balance_changed');
  }

  const instructions = await depositInstructions(input.plan);
  const reviewed = Transaction.from(input.plan.unsignedTransaction);
  assertFastTransaction(input.plan, reviewed, instructions);
  if (await phoenixNetworkFee(reviewed, input) > input.plan.feeLamports) {
    throw new FastPhoenixDepositError('The network fee changed. Review the new fee.', 'fee_changed');
  }
  try {
    const result = await signAndSubmitMultiAuthorityLegacyTransaction({
      feePayerAddress: input.plan.publicWalletAddress,
      idempotencyKey: input.plan.idempotencyKey,
      onSigned: (signature, signedTransactionBase64) => writePendingTradeAction({
        amountBaseUnits: input.plan.amountBaseUnits.toString(),
        expectedProviderCreditBaseUnits: input.plan.amountBaseUnits.toString(),
        expiresAtMs: input.plan.expiresAtMs,
        idempotencyKey: input.plan.idempotencyKey,
        kind: 'fast-collateral',
        owner: input.plan.tradingWalletAddress,
        provider: 'phoenix',
        providerBalanceBeforeBaseUnits: input.plan.phoenixBalanceBeforeBaseUnits.toString(),
        signature,
        signedTransactionBase64,
        updatedAtMs: Date.now(),
        version: 1,
      }),
      onSubmissionRejected: () => removePendingTradeAction(
        input.plan.tradingWalletAddress,
        'phoenix',
      ),
      publicSigner: input.publicSigner,
      requestSigner: input.signer,
      rpcUrl: input.rpcUrl,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      tradingOwnerAddress: input.plan.tradingWalletAddress,
      unsignedTransaction: input.plan.unsignedTransaction,
      verifyTransaction: (transaction) => assertFastTransaction(input.plan, transaction, instructions),
    });
    return result;
  } catch (cause) {
    if (cause instanceof TransactionSigningError && (
      cause.code === 'transaction_failed' || cause.code === 'submission_rejected'
    )) {
      await removePendingTradeAction(input.plan.tradingWalletAddress, 'phoenix');
    }
    throw cause;
  }
}

export function fastDepositErrorMessage(cause: unknown): string {
  if (cause instanceof FastPhoenixDepositError || cause instanceof TransactionSigningError) {
    return cause.message;
  }
  return 'Fast deposit did not complete. Review it again.';
}

type FastIntent = Pick<
  FastPhoenixDepositPlan,
  | 'apiOrigin'
  | 'amountBaseUnits'
  | 'centralState'
  | 'mint'
  | 'programId'
  | 'publicTransferBaseUnits'
  | 'publicWalletAddress'
  | 'stagedUsdcBaseUnits'
  | 'tradingWalletAddress'
  | 'vault'
>;

function depositInstructions(intent: FastIntent): Promise<readonly TransactionInstruction[]> {
  return getPhoenixDepositInstructions({
    apiOrigin: intent.apiOrigin,
    owner: intent.tradingWalletAddress,
    payer: intent.publicWalletAddress,
    mint: intent.mint,
    amount: intent.amountBaseUnits,
  });
}

function buildFastTransaction(
  intent: FastIntent,
  blockhash: string,
  instructions: readonly TransactionInstruction[],
): Transaction {
  const publicWallet = new PublicKey(intent.publicWalletAddress);
  const tradingWallet = new PublicKey(intent.tradingWalletAddress);
  const mint = new PublicKey(intent.mint);
  const publicToken = getAssociatedTokenAddressSync(mint, publicWallet);
  const tradingToken = getAssociatedTokenAddressSync(mint, tradingWallet);

  return new Transaction({ feePayer: publicWallet, recentBlockhash: blockhash }).add(
    createAssociatedTokenAccountIdempotentInstruction(
      publicWallet,
      tradingToken,
      tradingWallet,
      mint,
      TOKEN_PROGRAM_ID,
    ),
    createTransferCheckedInstruction(
      publicToken,
      mint,
      tradingToken,
      publicWallet,
      intent.publicTransferBaseUnits,
      USDC_DECIMALS,
      [],
      TOKEN_PROGRAM_ID,
    ),
    ...instructions,
  );
}

function assertFastTransaction(
  plan: FastPhoenixDepositPlan,
  actual: Transaction,
  instructions: readonly TransactionInstruction[],
): void {
  if (actual.recentBlockhash === undefined) {
    throw new FastPhoenixDepositError('Fast deposit has no current blockhash.', 'transaction_invalid');
  }
  const expected = buildFastTransaction(plan, actual.recentBlockhash, instructions);
  if (!Buffer.from(expected.serializeMessage()).equals(Buffer.from(actual.serializeMessage()))) {
    throw new FastPhoenixDepositError(
      'Fast deposit no longer matches the reviewed amount and wallets.',
      'transaction_mismatch',
    );
  }
}

function key(value: string, label: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw new FastPhoenixDepositError(`${label} is invalid.`, 'address_invalid');
  }
}
