import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import { isPhoenixPriceCurrent, type PhoenixMarketSnapshot } from './phoenixMarketData';
import type { PhoenixOrderPlan } from './phoenixOrder';
import { parseDecimal } from './phoenixOrderValidation';
import {
  PHOENIX_NETWORK_FEE_CAP_LAMPORTS, PhoenixTransactionSimulationError, quotePhoenixTransaction,
  unsignedBytes, verifyPhoenixInstructions, type PhoenixRpc,
} from './phoenixTransactions';

export type PhoenixRentAccount = { readonly address: string; readonly maxLamports?: bigint };

export function isPhoenixPreflightCurrent(input: {
  readonly plan: Pick<PhoenixOrderPlan, 'symbol' | 'orderType' | 'slippagePercent' | 'markPrice' | 'signedSide' | 'reduceOnly'> &
    Partial<Pick<PhoenixOrderPlan, 'takeProfit' | 'stopLoss'>>;
  readonly revision: string | null;
  readonly validUntilMs: number;
}, live: PhoenixMarketSnapshot, revision: string | null, now = Date.now()): boolean {
  const { plan } = input;
  if (now >= input.validUntilMs || revision !== input.revision || (plan.reduceOnly && revision === null) ||
      live.venueRef !== plan.symbol || !isPhoenixPriceCurrent(live, now)) return false;
  if (plan.orderType !== 'market') return true;
  const breached = (trigger: { readonly stopPrice: string } | null | undefined, above: boolean) => {
    if (trigger == null) return false;
    const price = parseDecimal(trigger.stopPrice, live.price.decimals);
    return above ? live.price.baseUnits >= price : live.price.baseUnits <= price;
  };
  if (breached(plan.takeProfit, plan.signedSide === 'bid') || breached(plan.stopLoss, plan.signedSide === 'ask')) return false;
  const tolerance = parseDecimal(plan.slippagePercent, 2);
  const mark = parseDecimal(plan.markPrice, 10);
  return plan.signedSide === 'bid'
    ? live.price.baseUnits * 10_000n <= mark * (10_000n + tolerance)
    : live.price.baseUnits * 10_000n >= mark * (10_000n - tolerance);
}

export async function quotePhoenixOrderTransaction(
  input: PhoenixRpc & { readonly account: string; readonly feePayer: string },
  instructions: readonly TransactionInstruction[],
  expiresAtMs: number,
  rentAccounts: readonly PhoenixRentAccount[],
  prepareWithPriority: boolean,
  recentBlockhash: string,
) {
  if (Date.now() >= expiresAtMs || input.signal?.aborted) throw new Error('The quote expired. Review it again.');
  verifyPhoenixInstructions(instructions, [input.account, input.feePayer]);
  const priority = prepareWithPriority && input.account === input.feePayer
    ? await readPriorityFee(input, instructions) : 0n;
  const quotedInstructions = priority === 0n ? instructions
    : [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }), ...instructions];
  const transaction = new Transaction({
    feePayer: new PublicKey(input.feePayer), recentBlockhash,
  }).add(...quotedInstructions);
  let unsignedTransaction: Uint8Array;
  try {
    unsignedTransaction = unsignedBytes(transaction);
  } catch (cause) {
    if (prepareWithPriority && cause instanceof Error && /too large|overruns/i.test(cause.message)) {
      throw new Error('Order exceeds Solana limits.');
    }
    throw cause;
  }
  const { feeLamports, accountLamports } = await quotePhoenixTransaction(
    transaction, input, rentAccounts.map(({ address }) => address),
  ).catch((cause: unknown) => {
    if (prepareWithPriority && cause instanceof PhoenixTransactionSimulationError && cause.exceedsComputeBudget) {
      throw new Error('Order exceeds Solana limits.');
    }
    throw cause;
  });
  const rentLamports = rentAccounts.reduce((total, account, index) => {
    const rent = accountLamports[index];
    if (rent == null || (account.maxLamports !== undefined && rent > account.maxLamports)) {
      throw new Error('The Phoenix account rent changed. Review the order again.');
    }
    return total + rent;
  }, 0n);
  if (feeLamports > PHOENIX_NETWORK_FEE_CAP_LAMPORTS || Date.now() >= expiresAtMs || input.signal?.aborted) {
    throw new Error('The Solana fee or quote changed. Review the order again.');
  }
  return { unsignedTransaction, feeLamports, rentLamports, instructions: quotedInstructions };
}

// Mainnet's per-transaction maximum limits the fee even when the default compute limit is used.
const MAX_COMPUTE_UNITS = 1_400_000n;
const SINGLE_SIGNATURE_FEE = 5_000n;
const MAX_MICROLAMPORTS = (PHOENIX_NETWORK_FEE_CAP_LAMPORTS - SINGLE_SIGNATURE_FEE) * 1_000_000n / MAX_COMPUTE_UNITS;

export function phoenixPriorityMicroLamports(fees: readonly number[]): bigint {
  const samples = fees.filter((fee) => Number.isSafeInteger(fee) && fee >= 0).sort((a, b) => a - b);
  const median = BigInt(samples[Math.floor(samples.length / 2)] ?? 0);
  return median > MAX_MICROLAMPORTS ? MAX_MICROLAMPORTS : median;
}

async function readPriorityFee(rpc: PhoenixRpc, instructions: readonly TransactionInstruction[]) {
  const accounts = [...new Set(instructions.flatMap((ix) =>
    ix.keys.flatMap((key) => key.isWritable ? [key.pubkey.toBase58()] : [])))].slice(0, 128);
  try {
    const fees = await signedSolanaRpc<readonly { readonly prioritizationFee: number }[]>({
      ...rpc, method: 'getRecentPrioritizationFees', params: [accounts], timeoutMs: 750,
    });
    return phoenixPriorityMicroLamports(fees.map(({ prioritizationFee }) => prioritizationFee));
  } catch {
    return 0n;
  }
}
