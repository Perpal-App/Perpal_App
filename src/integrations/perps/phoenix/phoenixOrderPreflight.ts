import { ComputeBudgetProgram, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import { fetchPhoenixPrice, isPhoenixPriceCurrent, type PhoenixMarketSnapshot } from './phoenixMarketData';
import { assertPhoenixOpeningDestination } from './phoenixIsolatedMargin';
import type { PhoenixOrderPlan } from './phoenixOrder';
import { assertPhoenixEntryPosition } from './phoenixPositionEntry';
import { parseDecimal } from './phoenixOrderValidation';
import { fetchFreshPhoenixPortfolio, type PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { hasPhoenixOrderDepth, readPhoenixExecutionBook, type PhoenixOrderBook } from './phoenixPublicMarket';
import { phoenixTraderRevision } from './phoenixTraderLive';
import {
  PHOENIX_NETWORK_FEE_CAP_LAMPORTS, PhoenixTransactionSimulationError, quotePhoenixTransaction,
  unsignedBytes, verifyPhoenixInstructions, type PhoenixRpc,
} from './phoenixTransactions';

export type PhoenixRentAccount = { readonly address: string; readonly maxLamports?: bigint };

export function assertReviewedOpenPosition(plan: Pick<PhoenixOrderPlan, 'symbol' | 'positionChange' | 'isolated'>, portfolio: PhoenixPortfolioSnapshot): void {
  if (!portfolio.initialized) throw new Error('Phoenix account unavailable.');
  assertPhoenixEntryPosition(portfolio, plan.symbol, plan.positionChange, plan.isolated?.subaccountIndex ?? 0);
  if (plan.isolated !== null && plan.positionChange === null) assertPhoenixOpeningDestination(portfolio, plan.isolated);
}

type ReviewedPrice = Pick<PhoenixOrderPlan, 'symbol' | 'orderType' | 'slippagePercent' | 'markPrice' | 'signedSide'> &
  Partial<Pick<PhoenixOrderPlan, 'marketPriceLimit' | 'takeProfit' | 'stopLoss'>>;

export function isPhoenixPreflightCurrent(input: {
  readonly plan: ReviewedPrice & Pick<PhoenixOrderPlan, 'reduceOnly'>;
  readonly revision: string | null;
  readonly validUntilMs: number;
}, live: PhoenixMarketSnapshot, revision: string | null, now = Date.now()): boolean {
  const { plan } = input;
  return now < input.validUntilMs && revision === input.revision && (!plan.reduceOnly || revision !== null) &&
    isReviewedPriceCurrent(plan, live, now);
}

function isReviewedPriceCurrent(plan: ReviewedPrice, live: PhoenixMarketSnapshot, now: number): boolean {
  if (live.venueRef !== plan.symbol || !isPhoenixPriceCurrent(live, now)) return false;
  if (plan.orderType !== 'market') return true;
  const breached = (trigger: { readonly stopPrice: string } | null | undefined, above: boolean) => {
    if (trigger == null) return false;
    const price = parseDecimal(trigger.stopPrice, live.price.decimals);
    return above ? live.price.baseUnits >= price : live.price.baseUnits <= price;
  };
  if (breached(plan.takeProfit, plan.signedSide === 'bid') || breached(plan.stopLoss, plan.signedSide === 'ask')) return false;
  if (plan.marketPriceLimit !== undefined) return true;
  const tolerance = parseDecimal(plan.slippagePercent, 2);
  const mark = parseDecimal(plan.markPrice, 10);
  return plan.signedSide === 'bid'
    ? live.price.baseUnits * 10_000n <= mark * (10_000n + tolerance)
    : live.price.baseUnits * 10_000n >= mark * (10_000n - tolerance);
}

type ReviewedPosition = Pick<PhoenixOrderPlan, 'symbol' | 'side' | 'isolated' | 'positionSequenceNumber' | 'amount'>;

export function assertReviewedClosePosition(plan: ReviewedPosition, portfolio: PhoenixPortfolioSnapshot): void {
  const position = portfolio.positions.find((row) => row.symbol === plan.symbol && row.side === plan.side &&
    row.subaccountIndex === (plan.isolated?.subaccountIndex ?? 0));
  if (position === undefined || position.positionSequenceNumber !== plan.positionSequenceNumber ||
      parseDecimal(position.amount, 10) !== parseDecimal(plan.amount, 10)) {
    throw new Error('Your position changed. Review the close again.');
  }
}

export function assertReviewedMarketDepth(plan: Pick<PhoenixOrderPlan, 'amount' | 'marketPriceLimit' | 'signedSide' | 'symbol'>, book: PhoenixOrderBook): void {
  if (plan.marketPriceLimit === undefined || plan.symbol !== book.symbol || !hasPhoenixOrderDepth(
    book, plan.signedSide, parseDecimal(plan.amount, 10), parseDecimal(plan.marketPriceLimit, 10),
  )) throw new Error('Not enough liquidity within the approved price range.');
}

/** A renewed draft is useful before signing. Once signed, only the approved order's deadline applies. */
export async function verifyPhoenixSignedOrder(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly plan: ReviewedPosition & ReviewedPrice & Pick<PhoenixOrderPlan, 'expiresAtMs' | 'reduceOnly' | 'positionChange'>;
  readonly revision: string | null;
  readonly readMarketMark?: (() => PhoenixMarketSnapshot) | undefined;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const { account, apiOrigin, plan, signal } = input;
  if (signal?.aborted || Date.now() >= plan.expiresAtMs) throw new Error('The quote expired. Review it again.');
  const revision = phoenixTraderRevision(apiOrigin, account);
  if (!plan.reduceOnly && input.revision !== null && revision !== null && revision !== input.revision) {
    throw new Error('Account changed. Review the order again.');
  }
  const needsMark = plan.orderType === 'market' && (plan.marketPriceLimit === undefined || plan.takeProfit != null || plan.stopLoss != null);
  const live = needsMark ? input.readMarketMark?.() : undefined;
  const [mark, portfolio] = await Promise.all([
    !needsMark ? null : live !== undefined && isPhoenixPriceCurrent(live) ? live : fetchPhoenixPrice(apiOrigin, plan.symbol, signal),
    revision !== null && revision === input.revision ? null : fetchFreshPhoenixPortfolio(apiOrigin, account, signal),
  ]);
  const now = Date.now();
  if (signal?.aborted || now >= plan.expiresAtMs) throw new Error('The quote expired. Review it again.');
  if (revision !== null && revision !== phoenixTraderRevision(apiOrigin, account)) {
    throw new Error('Account changed. Review the order again.');
  }
  if (portfolio !== null) {
    if (plan.reduceOnly) assertReviewedClosePosition(plan, portfolio);
    else assertReviewedOpenPosition(plan, portfolio);
  }
  if (mark !== null && !isReviewedPriceCurrent(plan, mark, now)) {
    throw new Error('The mark price moved beyond the reviewed limit. Review the order again.');
  }
  const book = plan.marketPriceLimit === undefined ? null : readPhoenixExecutionBook(apiOrigin, plan.symbol);
  if (book !== null) assertReviewedMarketDepth(plan, book);
}

export async function quotePhoenixOrderTransaction(
  input: PhoenixRpc & {
    readonly account: string;
    readonly feePayer: string;
    readonly positionAuthority?: string;
    readonly refundSigner?: { readonly publicKey: Uint8Array };
  },
  instructions: readonly TransactionInstruction[],
  expiresAtMs: number,
  rentAccounts: readonly PhoenixRentAccount[],
  prepareWithPriority: boolean,
  recentBlockhash: string,
) {
  if (Date.now() >= expiresAtMs || input.signal?.aborted) throw new Error('The quote expired. Review it again.');
  const allowedSigners = [input.account, input.feePayer];
  if (input.refundSigner !== undefined) allowedSigners.push(new PublicKey(input.refundSigner.publicKey).toBase58());
  verifyPhoenixInstructions(instructions, allowedSigners);
  const priority = prepareWithPriority && (input.account === input.feePayer || input.feePayer === input.positionAuthority)
    ? await readPriorityFee(input, instructions) : 0n;
  // A wallet can add its own priority price to an unsigned single-signer message.
  const explicitPrice = priority > 0n || (input.account === input.feePayer && input.refundSigner === undefined);
  // Pin the budget when pricing compute so wallet assertions cannot change the reviewed fee.
  const units = Math.min(Number(MAX_COMPUTE_UNITS), instructions.length * 200_000 + 20_000);
  const quotedInstructions = explicitPrice
    ? [
        ...(priority > 0n ? [ComputeBudgetProgram.setComputeUnitLimit({ units })] : []),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }),
        ...instructions,
      ]
    : instructions;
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
