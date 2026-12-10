import { decodeGlobalConfiguration, decodeTrader, decodeWithdrawQueueHeader } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, Transaction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { parseAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { storedLegacyTransactionIsCurrent } from '@/integrations/solana/signedLegacyTransaction';
import {
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { signAndSubmitPhoenixTransaction } from './phoenixTransactionSigner';
import { readSwapSubmissionAccounts, readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';
import { readSubmittedTransactionStatus } from '@/integrations/solana/transactionConfirmation';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

import { getPhoenixWithdrawalInstructions } from './phoenixCollateralInstructions';
import { fetchFreshPhoenixPortfolio } from './phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import { readPhoenixCrossTrader } from './phoenixPositionAuthority';
import {
  assertReviewedInstructions, budgetPhoenixInstructions, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhash, quotePhoenixTransaction, unsignedBytes,
  verifiedPhoenixClient, type PhoenixRpc,
} from './phoenixTransactions';

const PREFIX = 'perpal.phoenix.release.v1.';
const active = new Set<string>();
const listeners = new Map<string, Set<() => void>>();

export type PhoenixReleaseReceipt = {
  readonly creditedBaseUnits: bigint;
  readonly feeBaseUnits: bigint;
  readonly requestedBaseUnits: bigint;
};

export class PhoenixReleasePendingError extends Error {
  constructor() {
    super('The Phoenix withdrawal is still confirming.');
    this.name = 'PhoenixReleasePendingError';
  }
}

type WithdrawalInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly mint: string;
};

type PendingRelease = {
  readonly amount: string;
  readonly createsDestination?: boolean;
  readonly fee: string;
  readonly signature: string;
  readonly transaction: string;
};

export function availablePhoenixReturnBaseUnits(available: bigint, fee: bigint): bigint {
  return available > fee ? available - fee : 0n;
}

type PhoenixWithdrawalTerms = {
  readonly feeBaseUnits: bigint;
  readonly queued: boolean;
};

export async function fetchPhoenixWithdrawalTerms(apiOrigin: string, input: PhoenixRpc): Promise<PhoenixWithdrawalTerms> {
  return readWithdrawalTerms(await verifiedPhoenixClient(apiOrigin), input);
}

async function readWithdrawalTerms(
  exchange: Awaited<ReturnType<typeof verifiedPhoenixClient>>,
  input: PhoenixRpc,
): Promise<PhoenixWithdrawalTerms> {
  const { keys, client } = exchange;
  type Account = { readonly owner: string; readonly data: readonly [string, string] };
  const { value: [global, queue] } = await signedSolanaRpc<{ readonly value: readonly (Account | null)[] }>({
    method: 'getMultipleAccounts',
    params: [[keys.globalConfig, keys.withdrawQueue], { encoding: 'base64', commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  const program = client.pda.getProgramAddress();
  if (global?.owner !== program || queue?.owner !== program) {
    throw new Error('Phoenix withdrawal fee is unavailable.');
  }
  const config = decodeGlobalConfiguration(base64.decode(global.data[0]));
  if (config.withdrawQueueKey !== keys.withdrawQueue || config.quoteDecimals !== 6) {
    throw new Error('Phoenix withdrawal settings could not be verified.');
  }
  const state = decodeWithdrawQueueHeader(base64.decode(queue.data[0]));
  const queued = state.totalQueuedAmount > 0n;
  // This atomic route only supports immediate release. Verify its real debit and credit in simulation.
  return { feeBaseUnits: queued ? BigInt(state.withdrawalFee) : 0n, queued };
}

export async function ensurePhoenixCollateralInWallet(
  targetBalance: bigint | null,
  input: WithdrawalInput & {
    readonly feePayer: string;
    readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
    readonly reviewedGross: bigint;
    readonly reviewedFeeBaseUnits: bigint;
    readonly destinationRentLamports?: bigint;
    readonly reviewedUntilMs?: number;
  },
): Promise<PhoenixReleaseReceipt | null> {
  if (active.has(input.account)) throw new PhoenixReleasePendingError();
  active.add(input.account);
  try {
    if (input.reviewedUntilMs !== undefined && Date.now() >= input.reviewedUntilMs) throw new Error('Review the return again.');
    const pending = await read(input.account);
    if (pending !== null) throw new PhoenixReleasePendingError();
    const exchangeRequest = verifiedPhoenixClient(input.apiOrigin);
    const program = TOKEN_PROGRAM_ID.toBase58();
    const destinationRentCap = input.destinationRentLamports ?? 0n;
    const [exchange, { from: usdc, to: canonical }, portfolio, terms, destinationRent] = await Promise.all([
      exchangeRequest,
      exchangeRequest.then(({ keys }) => readSwapSubmissionAccounts({
        ...input,
        owner: input.account,
        from: { mint: input.mint, program },
        to: { mint: keys.canonicalMint, program },
      })),
      fetchFreshPhoenixPortfolio(input.apiOrigin, input.account, input.signal),
      exchangeRequest.then((verified) => readWithdrawalTerms(verified, input)),
      destinationRentCap > 0n ? readTokenAccountRent(input) : null,
    ]);
    if (targetBalance !== null && targetBalance <= usdc.amountBaseUnits) return null;
    if (targetBalance === null && input.account !== input.feePayer) throw new Error('Withdrawal wallet changed.');
    const fee = terms.feeBaseUnits;
    if (fee !== input.reviewedFeeBaseUnits || input.reviewedGross <= fee) {
      throw new Error('Phoenix withdrawal fee changed. Review the release again.');
    }
    const amount = input.reviewedGross - fee;
    if ((targetBalance !== null && targetBalance - usdc.amountBaseUnits > amount) || !portfolio.initialized ||
        parseAmount(portfolio.availableToWithdraw, 6).baseUnits < input.reviewedGross) {
      throw new Error('Phoenix withdrawable balance changed. Review the release again.');
    }
    if ((!usdc.exists && (destinationRent === null || destinationRent > destinationRentCap)) ||
        !canonical.exists || canonical.amountBaseUnits !== 0n) {
      throw new Error('Phoenix withdrawal accounts need reconciliation before releasing funds.');
    }
    if (terms.queued) throw new Error('Phoenix withdrawals are queued. Try again shortly.');

    const [instructions, blockhash, trader] = await Promise.all([
      getPhoenixWithdrawalInstructions({
        apiOrigin: input.apiOrigin, owner: input.account, payer: input.feePayer, mint: input.mint, amount,
      }),
      phoenixBlockhash(input),
      readPhoenixCrossTrader(input),
    ]);
    if (!instructions.some((instruction) => instruction.keys.some(
      ({ pubkey, isWritable }) => isWritable && pubkey.toBase58() === exchange.keys.withdrawQueue,
    ))) throw new Error('The Phoenix transaction uses a different withdrawal queue.');
    const reviewedInstructions = budgetPhoenixInstructions(instructions);
    const transaction = new Transaction({
      feePayer: new PublicKey(input.feePayer), recentBlockhash: blockhash,
    }).add(...reviewedInstructions);
    if (trader === null) throw new Error('Trading account unavailable.');
    const quote = await quotePhoenixTransaction(transaction, input, [trader.key, usdc.address]);
    const [postTrader, postUsdc] = quote.accounts;
    if (postTrader?.owner !== exchange.client.pda.getProgramAddress() || postTrader?.data?.[1] !== 'base64' ||
        postUsdc?.owner !== program || postUsdc.data?.[1] !== 'base64') {
      throw new Error('Couldn’t verify the transfer.');
    }
    const nextTrader = decodeTrader(base64.decode(postTrader.data[0]));
    const nextUsdc = AccountLayout.decode(base64.decode(postUsdc.data[0]));
    if (nextTrader.authority !== input.account || nextTrader.key !== trader.key ||
        nextUsdc.mint.toBase58() !== input.mint || nextUsdc.owner.toBase58() !== input.account ||
        trader.state.quoteLotCollateral - nextTrader.state.quoteLotCollateral !== input.reviewedGross ||
        nextUsdc.amount - usdc.amountBaseUnits !== amount) {
      throw new Error('Transfer quote changed.');
    }
    if (quote.feeLamports > PHOENIX_NETWORK_FEE_CAP_LAMPORTS) {
      throw new Error('Phoenix network fee changed. Review the release again.');
    }
    if (input.reviewedUntilMs !== undefined && Date.now() >= input.reviewedUntilMs) throw new Error('Review the return again.');
    const idempotencyKey = Crypto.randomUUID();
    const result = await signAndSubmitPhoenixTransaction({
      operation: 'phoenix_release',
      ...(input.feePayer === input.account ? {} : {
        onConfirmedSlot: (slot: number) => requestWalletBalanceRefresh(input.feePayer, slot),
      }),
      guardedFeeLimitLamports: quote.feeLamports,
      feePayerAddress: input.feePayer,
      idempotencyKey,
      requestSigner: input.signer,
      publicSigner: await input.publicSigner(),
      rpcUrl: input.rpcUrl,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      tradingOwnerAddress: input.account,
      unsignedTransaction: unsignedBytes(transaction),
      verifyTransaction: (tx) => assertReviewedInstructions(tx, input.feePayer, reviewedInstructions),
      onSigned: (signature, signedTransactionBase64) => {
        if (input.reviewedUntilMs !== undefined && Date.now() >= input.reviewedUntilMs) throw new Error('Review the return again.');
        return write(input.account, {
          amount: amount.toString(), createsDestination: !usdc.exists, fee: fee.toString(),
          signature, transaction: signedTransactionBase64,
        });
      },
      onSubmissionRejected: () => clear(input.account),
    });
    if (result.status !== 'confirmed') throw new PhoenixReleasePendingError();
    return await verifyReleaseCredit(input, result.signature, !usdc.exists, amount, fee);
  } finally {
    active.delete(input.account);
  }
}

export async function resumePhoenixCollateralWithdrawalToWallet(input: WithdrawalInput): Promise<PhoenixReleaseReceipt> {
  if (active.has(input.account)) throw new PhoenixReleasePendingError();
  active.add(input.account);
  try {
    const pending = await read(input.account);
    if (pending === null) throw new Error('No Phoenix release is waiting to resume.');
    return await settle(input, pending);
  } finally {
    active.delete(input.account);
  }
}

async function settle(input: WithdrawalInput, pending: PendingRelease): Promise<PhoenixReleaseReceipt> {
  const status = await readSubmittedTransactionStatus({
    rpcUrl: input.rpcUrl, signer: input.signer, signature: pending.signature,
    requireConfirmedFailure: true,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (status === 'confirmed') {
    return verifyReleaseCredit(input, pending.signature, pending.createsDestination === true,
      BigInt(pending.amount), BigInt(pending.fee));
  }
  if (status === 'failed') {
    await clear(input.account);
    throw new Error('Phoenix release failed on Solana. The network fee may apply.');
  }
  if (status !== 'processed' && !await storedLegacyTransactionIsCurrent({
    rpcUrl: input.rpcUrl, signer: input.signer, signedTransactionBase64: pending.transaction,
  })) {
    await clear(input.account);
    throw new Error('The Phoenix release expired. Review a new withdrawal.');
  }
  throw new PhoenixReleasePendingError();
}

async function verifyReleaseCredit(
  input: WithdrawalInput, signature: string, createsDestination: boolean, expected: bigint, fee: bigint,
): Promise<PhoenixReleaseReceipt> {
  const credit = await readReleaseCredit(input, signature, createsDestination);
  if (credit === null) throw new PhoenixReleasePendingError();
  if (credit.amount !== expected) throw new Error('Phoenix USDC credit differs from the reviewed release.');
  await clear(input.account);
  requestWalletBalanceRefresh(input.account, credit.slot);
  publishConfirmedPortfolioActivity(input.account, 'wallet');
  void refreshPhoenixPortfolioSnapshot({
    account: input.account, apiOrigin: input.apiOrigin, forceNetwork: true, minimumSlot: credit.slot,
  }).catch(() => undefined);
  return { creditedBaseUnits: credit.amount, feeBaseUnits: fee, requestedBaseUnits: credit.amount + fee };
}

type TokenBalance = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };

async function readReleaseCredit(input: WithdrawalInput, signature: string, createsDestination: boolean) {
  const tx = await signedSolanaRpc<null | {
    slot: number;
    transaction: { message: { accountKeys: readonly string[] } };
    meta: {
      err: unknown;
      preTokenBalances?: readonly TokenBalance[];
      postTokenBalances?: readonly TokenBalance[];
    } | null;
  }>({
    method: 'getTransaction',
    params: [signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 0 }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (tx === null || !Number.isSafeInteger(tx.slot) || tx.slot <= 0 || tx.meta === null || tx.meta.err !== null) return null;
  const token = getAssociatedTokenAddressSync(new PublicKey(input.mint), new PublicKey(input.account));
  const index = tx.transaction.message.accountKeys.indexOf(token.toBase58());
  if (index < 0) return null;
  const matches = ({ accountIndex, mint }: TokenBalance) => accountIndex === index && mint === input.mint;
  const pre = tx.meta.preTokenBalances?.find(matches)?.uiTokenAmount.amount;
  const post = tx.meta.postTokenBalances?.find(matches)?.uiTokenAmount.amount;
  return post === undefined || (pre === undefined && !createsDestination)
    ? null
    : { amount: BigInt(post) - BigInt(pre ?? '0'), slot: tx.slot };
}

export async function hasPendingPhoenixWithdrawal(account: string): Promise<boolean> {
  return await read(account) !== null;
}

export async function pendingPhoenixWithdrawalBaseUnits(account: string): Promise<bigint | null> {
  const pending = await read(account);
  return pending === null ? null : BigInt(pending.amount) + BigInt(pending.fee);
}

export function subscribePhoenixWithdrawal(account: string, listener: () => void): () => void {
  const set = listeners.get(account) ?? new Set<() => void>();
  listeners.set(account, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(account);
  };
}

async function key(account: string): Promise<string> {
  return PREFIX + await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, account);
}

async function read(account: string): Promise<PendingRelease | null> {
  const value = await SecureStore.getItemAsync(await key(account));
  if (value === null) return null;
  const row = JSON.parse(value) as Partial<PendingRelease>;
  if (typeof row.amount !== 'string' || !/^\d+$/u.test(row.amount) ||
      typeof row.fee !== 'string' || !/^\d+$/u.test(row.fee) ||
      typeof row.signature !== 'string' || typeof row.transaction !== 'string') {
    throw new Error('The saved Phoenix release is invalid.');
  }
  return { amount: row.amount, createsDestination: row.createsDestination === true, fee: row.fee, signature: row.signature, transaction: row.transaction };
}

async function write(account: string, release: PendingRelease): Promise<void> {
  await SecureStore.setItemAsync(await key(account), JSON.stringify(release));
  for (const listener of listeners.get(account) ?? []) listener();
}

async function clear(account: string): Promise<void> {
  await SecureStore.deleteItemAsync(await key(account));
  for (const listener of listeners.get(account) ?? []) listener();
}
