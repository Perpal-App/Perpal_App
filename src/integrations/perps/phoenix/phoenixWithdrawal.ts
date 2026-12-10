import { decodeGlobalConfiguration, decodeTrader, decodeWithdrawQueueHeader, type Authority } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, Transaction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { signedSolanaRpc, SolanaRpcError } from '@/integrations/api/signedSolanaRpc';
import { logTradeTiming, type TradeTimingContext } from '@/integrations/observability/tradeTiming';
import {
  storedLegacyTransactionIsCurrent, submitSignedLegacyTransaction, TransactionSigningError,
} from '@/integrations/solana/signedLegacyTransaction';
import {
  submitSignedMultiAuthorityLegacyTransaction,
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { signAndSubmitPhoenixTransaction } from './phoenixTransactionSigner';
import {
  decodeSwapSubmissionAccount, readTokenAccountRent, type EncodedSwapAccount,
} from '@/integrations/solana/stablecoinSwapBalances';
import { readSubmittedTransactionStatus } from '@/integrations/solana/transactionConfirmation';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

import { getPhoenixWithdrawalInstructions } from './phoenixCollateralInstructions';
import { readPhoenixWithdrawableBaseUnits } from './phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import { decodePhoenixCrossTrader } from './phoenixPositionAuthority';
import {
  assertReviewedInstructions, budgetPhoenixInstructions, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhashLifetime, quotePhoenixTransaction, unsignedBytes,
  verifiedPhoenixClient, type PhoenixRpc,
} from './phoenixTransactions';

const PREFIX = 'perpal.phoenix.release.v1.';
const RELEASE_RELAY_INTERVAL_MS = 10_000;
const active = new Set<string>();
const waitingForCredit = new Map<string, string>();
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

export class PhoenixReleaseOutcomeError extends Error {}

type WithdrawalInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly mint: string;
};

type PendingRelease = {
  readonly amount: string;
  readonly createsDestination?: boolean;
  readonly fee: string;
  readonly lastValidBlockHeight?: number;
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

type VerifiedExchange = Awaited<ReturnType<typeof verifiedPhoenixClient>>;

export async function fetchPhoenixWithdrawalTerms(apiOrigin: string, input: PhoenixRpc): Promise<PhoenixWithdrawalTerms> {
  return readWithdrawalTerms(await verifiedPhoenixClient(apiOrigin), input);
}

async function readWithdrawalTerms(
  exchange: VerifiedExchange,
  input: PhoenixRpc,
): Promise<PhoenixWithdrawalTerms> {
  const { keys } = exchange;
  const { value: [global, queue] } = await signedSolanaRpc<{ readonly value: readonly (EncodedSwapAccount | null)[] }>({
    method: 'getMultipleAccounts',
    params: [[keys.globalConfig, keys.withdrawQueue], { encoding: 'base64', commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return decodeWithdrawalTerms(exchange, global, queue);
}

function decodeWithdrawalTerms(
  { keys, client }: VerifiedExchange,
  global: EncodedSwapAccount | null | undefined,
  queue: EncodedSwapAccount | null | undefined,
): PhoenixWithdrawalTerms {
  const program = client.pda.getProgramAddress();
  if (global?.owner !== program || queue?.owner !== program ||
      global.data?.[1] !== 'base64' || queue.data?.[1] !== 'base64' || global.executable || queue.executable) {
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

async function readWithdrawalAccounts(exchange: VerifiedExchange, input: WithdrawalInput) {
  const { keys, client } = exchange;
  const owner = new PublicKey(input.account);
  const program = TOKEN_PROGRAM_ID;
  const [walletMint, collateralMint] = [new PublicKey(input.mint), new PublicKey(keys.canonicalMint)];
  const wallet = getAssociatedTokenAddressSync(walletMint, owner);
  const collateral = getAssociatedTokenAddressSync(collateralMint, owner);
  const traderAddress = await client.pda.getTraderAddress({
    authority: input.account as Authority, traderPdaIndex: 0, subaccountIndex: 0,
  });
  const { context, value } = await signedSolanaRpc<{
    readonly context: { readonly slot: number }; readonly value: readonly (EncodedSwapAccount | null)[];
  }>({
    ...input, method: 'getMultipleAccounts',
    params: [[keys.globalConfig, keys.withdrawQueue, wallet.toBase58(), collateral.toBase58(), traderAddress],
      { commitment: 'confirmed', encoding: 'base64' }],
  });
  const [global, queue, usdc, canonical, trader] = value;
  if (value.length !== 5 || trader === undefined || !Number.isSafeInteger(context?.slot) || context.slot <= 0) {
    throw new Error('Withdrawal accounts unavailable.');
  }
  return {
    slot: context.slot, terms: decodeWithdrawalTerms(exchange, global, queue), trader,
    usdc: decodeSwapSubmissionAccount(owner, { address: wallet, mint: walletMint, program }, usdc),
    canonical: decodeSwapSubmissionAccount(owner, { address: collateral, mint: collateralMint, program }, canonical),
  };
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
    readonly approvedAtMs?: number;
  },
): Promise<PhoenixReleaseReceipt | null> {
  if (active.has(input.account)) throw new PhoenixReleasePendingError();
  active.add(input.account);
  let saved = false;
  try {
    const traced = { ...input, traceId: Crypto.randomUUID() };
    const timing: TradeTimingContext = {
      action: 'withdraw', provider: 'phoenix', intentStartedAtMs: input.approvedAtMs ?? performance.now(),
      traceId: traced.traceId,
    };
    if (input.reviewedUntilMs !== undefined && Date.now() >= input.reviewedUntilMs) throw new Error('Review the return again.');
    const pending = await read(input.account);
    if (pending !== null) throw new PhoenixReleasePendingError();
    if (targetBalance === null && input.account !== input.feePayer) throw new Error('Withdrawal wallet changed.');
    const exchangeRequest = verifiedPhoenixClient(input.apiOrigin);
    const program = TOKEN_PROGRAM_ID.toBase58();
    const destinationRentCap = input.destinationRentLamports ?? 0n;
    const prepare = async (amount: bigint) => {
      const blockhashStartedAtMs = performance.now();
      const [instructions, lifetime] = await Promise.all([
        getPhoenixWithdrawalInstructions({
          apiOrigin: input.apiOrigin, owner: input.account, payer: input.feePayer, mint: input.mint, amount,
        }),
        phoenixBlockhashLifetime(traced),
      ]);
      return { instructions, lifetime, blockhashStartedAtMs };
    };
    const reviewedNet = input.reviewedGross - input.reviewedFeeBaseUnits;
    const preparation = targetBalance === null && reviewedNet > 0n ? prepare(reviewedNet) : null;
    void preparation?.catch(() => undefined);
    const [exchange, accounts, withdrawable, destinationRent] = await Promise.all([
      exchangeRequest,
      exchangeRequest.then((verified) => readWithdrawalAccounts(verified, traced)),
      // Portfolio already checked the reviewed amount. Its exact transaction simulation below
      // rechecks the live withdrawal rules even if the venue's HTTP snapshot is behind.
      targetBalance === null ? null : readPhoenixWithdrawableBaseUnits(input.apiOrigin, input.account, input.signal),
      destinationRentCap > 0n ? readTokenAccountRent(traced) : null,
    ]);
    const { usdc, canonical, terms } = accounts;
    if (targetBalance !== null && targetBalance <= usdc.amountBaseUnits) return null;
    const fee = terms.feeBaseUnits;
    if (fee !== input.reviewedFeeBaseUnits || input.reviewedGross <= fee) {
      throw new Error('Phoenix withdrawal fee changed. Review the release again.');
    }
    const amount = input.reviewedGross - fee;
    if (targetBalance !== null && (targetBalance - usdc.amountBaseUnits > amount ||
        withdrawable === null || withdrawable < input.reviewedGross)) {
      throw new Error('Phoenix withdrawable balance changed. Review the release again.');
    }
    if ((!usdc.exists && (destinationRent === null || destinationRent > destinationRentCap)) ||
        !canonical.exists || canonical.amountBaseUnits !== 0n) {
      throw new Error('Phoenix withdrawal accounts need reconciliation before releasing funds.');
    }
    if (terms.queued) throw new Error('Phoenix withdrawals are queued. Try again shortly.');

    const { instructions, lifetime, blockhashStartedAtMs } = await (preparation ?? prepare(amount));
    if (!instructions.some((instruction) => instruction.keys.some(
      ({ pubkey, isWritable }) => isWritable && pubkey.toBase58() === exchange.keys.withdrawQueue,
    ))) throw new Error('The Phoenix transaction uses a different withdrawal queue.');
    const reviewedInstructions = budgetPhoenixInstructions(instructions);
    const transaction = new Transaction({
      feePayer: new PublicKey(input.feePayer), recentBlockhash: lifetime.blockhash,
    }).add(...reviewedInstructions);
    const trader = decodePhoenixCrossTrader(accounts.trader, input.account, exchange.client.pda.getProgramAddress());
    if (trader === null) throw new Error('Trading account unavailable.');
    const [quote, publicSigner] = await Promise.all([
      quotePhoenixTransaction(transaction, traced, [trader.key, usdc.address], accounts.slot),
      input.publicSigner(),
    ]);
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
    logTradeTiming(timing, 'prepare_transaction', timing.intentStartedAtMs, 'ok');
    const idempotencyKey = Crypto.randomUUID();
    const result = await signAndSubmitPhoenixTransaction({
      operation: 'phoenix_release',
      confirmationWindowMs: 8_000,
      ...(input.feePayer === input.account ? {} : {
        onConfirmedSlot: (slot: number) => requestWalletBalanceRefresh(input.feePayer, slot),
      }),
      guardedFeeLimitLamports: quote.feeLamports,
      feePayerAddress: input.feePayer,
      idempotencyKey,
      requestSigner: input.signer,
      publicSigner,
      rpcUrl: input.rpcUrl,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      tradingOwnerAddress: input.account,
      tradeTiming: timing,
      unsignedTransaction: unsignedBytes(transaction),
      verifiedUnsignedAtMs: blockhashStartedAtMs,
      verifyTransaction: (tx) => assertReviewedInstructions(tx, input.feePayer, reviewedInstructions),
      onSigned: async (signature, signedTransactionBase64, signedBlockHeight) => {
        if (input.reviewedUntilMs !== undefined && Date.now() >= input.reviewedUntilMs) throw new Error('Review the return again.');
        const lastValidBlockHeight = input.account === input.feePayer ? lifetime.lastValidBlockHeight : signedBlockHeight;
        await write(input.account, {
          amount: amount.toString(), createsDestination: !usdc.exists, fee: fee.toString(),
          ...(lastValidBlockHeight === undefined ? {} : { lastValidBlockHeight }),
          signature, transaction: signedTransactionBase64,
        });
        saved = true;
      },
    });
    if (result.status !== 'confirmed') {
      logTradeTiming(timing, 'intent_to_chain_confirmation', timing.intentStartedAtMs, 'unknown');
      throw new PhoenixReleasePendingError();
    }
    const receipt = await verifyReleaseCredit(traced, result.signature, !usdc.exists, amount, fee);
    logTradeTiming(timing, 'intent_to_chain_confirmation', timing.intentStartedAtMs, 'ok');
    return receipt;
  } catch (cause) {
    if (!saved || cause instanceof PhoenixReleaseOutcomeError) throw cause;
    if (cause instanceof TransactionSigningError && cause.code === 'transaction_failed') {
      await clear(input.account);
      throw new PhoenixReleaseOutcomeError('USDC transfer failed on-chain.');
    }
    throw new PhoenixReleasePendingError();
  } finally {
    active.delete(input.account);
    notifyWithdrawal(input.account);
  }
}

export async function resumePhoenixCollateralWithdrawalToWallet(input: WithdrawalInput): Promise<PhoenixReleaseReceipt> {
  if (active.has(input.account)) throw new PhoenixReleasePendingError();
  active.add(input.account);
  try {
    const pending = await read(input.account);
    if (pending === null) throw new Error('No USDC transfer pending.');
    return await settle(input, pending);
  } finally {
    active.delete(input.account);
    notifyWithdrawal(input.account);
  }
}

async function settle(input: WithdrawalInput, pending: PendingRelease): Promise<PhoenixReleaseReceipt> {
  const awaitingCredit = waitingForCredit.get(input.account) === pending.signature;
  if (awaitingCredit) {
    try {
      return await verifyReleaseCredit(input, pending.signature, pending.createsDestination === true,
        BigInt(pending.amount), BigInt(pending.fee));
    } catch (cause) {
      if (!(cause instanceof PhoenixReleasePendingError)) throw cause;
    }
  }
  const statusRequest = {
    rpcUrl: input.rpcUrl, signer: input.signer, signature: pending.signature,
    operation: 'phoenix_release',
    requireConfirmedFailure: true,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  };
  let status = await readSubmittedTransactionStatus(statusRequest);
  if (status === 'not-found') {
    const expirySlot = await releaseExpirySlot(input, pending);
    if (expirySlot === null) {
      await relaySavedRelease(input, pending);
      throw new PhoenixReleasePendingError();
    }
    // The signature could have landed between the first status read and the expiry check.
    status = await readSubmittedTransactionStatus({ ...statusRequest, minimumContextSlot: expirySlot });
  }
  if (status === 'confirmed') {
    if (awaitingCredit) throw new PhoenixReleasePendingError();
    return verifyReleaseCredit(input, pending.signature, pending.createsDestination === true,
      BigInt(pending.amount), BigInt(pending.fee));
  }
  if (status === 'failed') {
    await clear(input.account);
    throw new PhoenixReleaseOutcomeError('USDC transfer failed on-chain.');
  }
  if (status === 'not-found') {
    await clear(input.account);
    throw new PhoenixReleaseOutcomeError('USDC transfer expired.');
  }
  throw new PhoenixReleasePendingError();
}

async function releaseExpirySlot(input: WithdrawalInput, pending: PendingRelease): Promise<number | null> {
  // Older records kept the signed blockhash but did not store its last valid block height.
  if (pending.lastValidBlockHeight === undefined && await storedLegacyTransactionIsCurrent({
    ...input, signedTransactionBase64: pending.transaction,
  })) return null;
  const { blockHeight, absoluteSlot } = await signedSolanaRpc<{ blockHeight: number; absoluteSlot: number }>({
    ...input, method: 'getEpochInfo', params: [{ commitment: 'finalized' }],
  });
  if (!Number.isSafeInteger(blockHeight) || blockHeight < 0 || !Number.isSafeInteger(absoluteSlot) || absoluteSlot <= 0) {
    throw new PhoenixReleasePendingError();
  }
  return pending.lastValidBlockHeight === undefined || blockHeight > pending.lastValidBlockHeight ? absoluteSlot : null;
}

async function relaySavedRelease(input: WithdrawalInput, pending: PendingRelease): Promise<void> {
  if (input.signal?.aborted) return;
  // The gateway caches each relay attempt. Reuse the same key within each interval and only relay the
  // original signed bytes, which can execute once on-chain regardless of how many providers receive them.
  const interval = Math.floor(Date.now() / RELEASE_RELAY_INTERVAL_MS);
  const idempotencyKey = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,
    `phoenix_release:${pending.signature}:${interval}`);
  if (input.signal?.aborted) return;
  const submission = {
    ...input, expectedSignature: pending.signature, idempotencyKey, owner: input.account,
    signedTransactionBase64: pending.transaction, timeoutMs: 5_000, waitForConfirmation: false,
  };
  try {
    if (Transaction.from(base64.decode(pending.transaction)).signatures.length > 1) {
      await submitSignedMultiAuthorityLegacyTransaction({ ...submission, requestSigner: input.signer });
    } else {
      await submitSignedLegacyTransaction({
        ...submission,
        ...(pending.lastValidBlockHeight === undefined ? {} : { providerMaxRetries: null, skipBroadcastPreflight: true }),
      });
    }
  } catch (cause) {
    if (!(cause instanceof SolanaRpcError)) throw cause;
    // The relay's response cannot determine the outcome of a signature already sent to Solana.
  }
}

async function verifyReleaseCredit(
  input: WithdrawalInput, signature: string, createsDestination: boolean, expected: bigint, fee: bigint,
): Promise<PhoenixReleaseReceipt> {
  const credit = await readReleaseCredit(input, signature, createsDestination);
  if (credit === null) {
    waitingForCredit.set(input.account, signature);
    if (waitingForCredit.size > 4) waitingForCredit.delete(waitingForCredit.keys().next().value!);
    throw new PhoenixReleasePendingError();
  }
  await clear(input.account);
  requestWalletBalanceRefresh(input.account, credit.slot);
  publishConfirmedPortfolioActivity(input.account, 'wallet');
  void refreshPhoenixPortfolioSnapshot({
    account: input.account, apiOrigin: input.apiOrigin, forceNetwork: true, minimumSlot: credit.slot,
  }).catch(() => undefined);
  if (credit.amount !== expected) throw new PhoenixReleaseOutcomeError('USDC credit differed.');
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
    ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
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

export function isPhoenixWithdrawalActive(account: string): boolean {
  return active.has(account);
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
  return {
    amount: row.amount, createsDestination: row.createsDestination === true, fee: row.fee,
    ...(typeof row.lastValidBlockHeight === 'number' && Number.isSafeInteger(row.lastValidBlockHeight) &&
        row.lastValidBlockHeight > 0 ? { lastValidBlockHeight: row.lastValidBlockHeight } : {}),
    signature: row.signature, transaction: row.transaction,
  };
}

async function write(account: string, release: PendingRelease): Promise<void> {
  await SecureStore.setItemAsync(await key(account), JSON.stringify(release));
  notifyWithdrawal(account);
}

async function clear(account: string): Promise<void> {
  await SecureStore.deleteItemAsync(await key(account));
  waitingForCredit.delete(account);
  notifyWithdrawal(account);
}

function notifyWithdrawal(account: string): void {
  for (const listener of listeners.get(account) ?? []) listener();
}
