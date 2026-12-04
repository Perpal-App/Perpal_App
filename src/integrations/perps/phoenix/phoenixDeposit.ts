import { PublicKey, Transaction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { parseAmount } from '@/domain/money/amount';
import {
  signAndSubmitMultiAuthorityLegacyTransaction,
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import {
  readNativeSolBalance,
  readSwapTokenAccount,
  readTokenAccountRent,
} from '@/integrations/solana/stablecoinSwapBalances';
import type { SubmittedTransactionResult } from '@/integrations/solana/transactionConfirmation';

import { getPhoenixDepositInstructions, phoenixCollateralMint } from './phoenixCollateralInstructions';
import { fetchFreshPhoenixAccount } from './phoenixPortfolio';
import {
  assertReviewedInstructions, phoenixBlockhash, phoenixNetworkFee, quotePhoenixTransaction,
  unsignedBytes, type PhoenixRpc,
} from './phoenixTransactions';

const PLAN_LIFETIME_MS = 45_000;

// Perpal's launch minimum for a USDC top-up. Order size and margin have their own checks.
export const PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS = 1_000_000n;

type DepositIntent = {
  readonly apiOrigin: string;
  readonly amountBaseUnits: bigint;
  readonly feePayer: string;
  readonly mint: string;
  readonly owner: string;
};

export type PhoenixDepositPlan = DepositIntent & {
  readonly expiresAtMs: number;
  readonly feeLamports: bigint;
  readonly rentLamports: bigint;
  readonly idempotencyKey: string;
  readonly providerBalanceBeforeBaseUnits: bigint;
  readonly simulation: 'passed' | 'insufficient-token' | 'insufficient-sol';
  readonly solBalanceLamports: bigint;
  readonly tokenBalanceBaseUnits: bigint;
  readonly unsignedTransaction: Uint8Array;
};

export async function preparePhoenixDeposit(input: DepositIntent & PhoenixRpc & {
  readonly providerBalanceBeforeBaseUnits: bigint;
}): Promise<PhoenixDepositPlan> {
  if (input.amountBaseUnits < PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS ||
      input.amountBaseUnits > 0xffff_ffff_ffff_ffffn) {
    throw new Error('Enter a deposit of at least 1 USDC.');
  }
  if (!new PublicKey(input.owner).equals(new PublicKey(input.signer.publicKey))) {
    throw new Error('The trading account changed. Review the deposit again.');
  }
  const [transaction, solBalanceLamports, token, collateral, tokenRent] = await Promise.all([
    buildDeposit(input, input),
    readNativeSolBalance({ ...input, owner: input.feePayer }),
    readSwapTokenAccount({ ...input, decimals: 6 }),
    phoenixCollateralMint(input.apiOrigin).then((mint) => readSwapTokenAccount({ ...input, mint, decimals: 6 })),
    readTokenAccountRent(input),
  ]);

  const feeLamports = await phoenixNetworkFee(transaction, input);
  const rentLamports = collateral.exists ? 0n : tokenRent;
  const simulation = token.amountBaseUnits < input.amountBaseUnits ? 'insufficient-token'
    : solBalanceLamports < feeLamports + rentLamports ? 'insufficient-sol' : 'passed';
  if (simulation === 'passed') await quotePhoenixTransaction(transaction, input);
  const { apiOrigin, amountBaseUnits, feePayer, mint, owner, providerBalanceBeforeBaseUnits } = input;
  return {
    apiOrigin, amountBaseUnits, feePayer, mint, owner, providerBalanceBeforeBaseUnits,
    expiresAtMs: Date.now() + PLAN_LIFETIME_MS,
    feeLamports, rentLamports, solBalanceLamports, simulation,
    tokenBalanceBaseUnits: token.amountBaseUnits,
    idempotencyKey: Crypto.randomUUID(),
    unsignedTransaction: unsignedBytes(transaction),
  };
}

export async function submitPhoenixDeposit(input: PhoenixRpc & {
  readonly plan: PhoenixDepositPlan;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly onSigned: (signature: string, signedTransactionBase64: string) => Promise<void>;
  readonly onSubmissionRejected: () => Promise<void>;
}): Promise<SubmittedTransactionResult> {
  const { plan } = input;
  if (Date.now() >= plan.expiresAtMs || plan.simulation !== 'passed') {
    throw new Error('Phoenix deposit preview expired or is not fundable.');
  }
  const [current, account] = await Promise.all([
    preparePhoenixDeposit({ ...plan, ...input }),
    fetchFreshPhoenixAccount(plan.apiOrigin, plan.owner, input.signal),
  ]);
  if (!account.initialized || current.simulation !== 'passed' ||
      current.rentLamports > plan.rentLamports || current.feeLamports > plan.feeLamports) {
    throw new Error('Phoenix deposit availability or costs changed. Review it again.');
  }
  const rebuilt = Transaction.from(current.unsignedTransaction);
  const reviewed = Transaction.from(plan.unsignedTransaction);
  assertReviewedInstructions(rebuilt, plan.feePayer, reviewed.instructions);
  const balanceBefore = parseAmount(account.balance, 6).baseUnits;
  if (balanceBefore !== plan.providerBalanceBeforeBaseUnits) {
    throw new Error('Phoenix trading balance changed. Review the deposit again.');
  }
  return signAndSubmitMultiAuthorityLegacyTransaction({
    operation: 'phoenix_collateral',
    feePayerAddress: plan.feePayer,
    tradingOwnerAddress: plan.owner,
    idempotencyKey: plan.idempotencyKey,
    publicSigner: await input.publicSigner(),
    requestSigner: input.signer,
    rpcUrl: input.rpcUrl,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    unsignedTransaction: current.unsignedTransaction,
    verifyTransaction: (transaction) => assertReviewedInstructions(transaction, plan.feePayer, rebuilt.instructions),
    onSigned: input.onSigned,
    onSubmissionRejected: input.onSubmissionRejected,
  });
}

async function buildDeposit(intent: DepositIntent, rpc: PhoenixRpc): Promise<Transaction> {
  const [blockhash, instructions] = await Promise.all([
    phoenixBlockhash(rpc),
    getPhoenixDepositInstructions({
      apiOrigin: intent.apiOrigin, mint: intent.mint, owner: intent.owner,
      payer: intent.feePayer, amount: intent.amountBaseUnits,
    }),
  ]);
  return new Transaction({ feePayer: new PublicKey(intent.feePayer), recentBlockhash: blockhash })
    .add(...instructions);
}
