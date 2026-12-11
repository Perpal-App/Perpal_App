import { decodeGlobalConfiguration, decodeTrader, decodeWithdrawQueueHeader, type Authority } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, Transaction } from '@solana/web3.js';

import { signedSolanaRpc, signedSolanaRpcBatch, type SignedRpcBatchResult } from '@/integrations/api/signedSolanaRpc';
import { logTradeTiming, type TradeTimingContext } from '@/integrations/observability/tradeTiming';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { decodeSwapSubmissionAccount, readTokenAccountRent, type EncodedSwapAccount } from '@/integrations/solana/stablecoinSwapBalances';

import { getPhoenixWithdrawalInstructions } from './phoenixCollateralInstructions';
import { readPhoenixWithdrawableBaseUnits } from './phoenixPortfolio';
import { decodePhoenixCrossTrader } from './phoenixPositionAuthority';
import {
  budgetPhoenixInstructions, decodePhoenixQuote, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhashLifetime,
  phoenixQuoteRequests, quotePhoenixTransaction, verifiedPhoenixClient, type PhoenixQuoteResponse, type PhoenixRpc,
} from './phoenixTransactions';

export type WithdrawalInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly mint: string;
};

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

type AccountResponse = {
  readonly context: { readonly slot: number };
  readonly value: readonly (EncodedSwapAccount | null)[];
};

async function withdrawalAccountRequest({ keys, client }: VerifiedExchange, input: WithdrawalInput) {
  const owner = new PublicKey(input.account);
  const walletMint = new PublicKey(input.mint);
  const collateralMint = new PublicKey(keys.canonicalMint);
  const wallet = getAssociatedTokenAddressSync(walletMint, owner);
  const collateral = getAssociatedTokenAddressSync(collateralMint, owner);
  const traderAddress = await client.pda.getTraderAddress({
    authority: input.account as Authority, traderPdaIndex: 0, subaccountIndex: 0,
  });
  const request = {
    method: 'getMultipleAccounts',
    params: [[keys.globalConfig, keys.withdrawQueue, wallet.toBase58(), collateral.toBase58(), traderAddress],
      { commitment: 'confirmed', encoding: 'base64' }],
  };
  return { request, owner, walletMint, collateralMint, wallet, collateral, traderAddress };
}

function decodeWithdrawalAccounts(
  exchange: VerifiedExchange,
  { owner, walletMint, collateralMint, wallet, collateral }: Awaited<ReturnType<typeof withdrawalAccountRequest>>,
  { context, value }: AccountResponse,
) {
  if (!Array.isArray(value) || value.length !== 5 || !Number.isSafeInteger(context?.slot) || context.slot <= 0) {
    throw new Error('Withdrawal accounts unavailable.');
  }
  const [global, queue, usdc, canonical, trader] = value;
  return {
    slot: context.slot, terms: decodeWithdrawalTerms(exchange, global, queue), trader: trader ?? null,
    usdc: decodeSwapSubmissionAccount(owner, { address: wallet, mint: walletMint, program: TOKEN_PROGRAM_ID }, usdc),
    canonical: decodeSwapSubmissionAccount(owner, { address: collateral, mint: collateralMint, program: TOKEN_PROGRAM_ID }, canonical),
  };
}

export type PhoenixWithdrawalBlockhash = {
  readonly lifetime: Awaited<ReturnType<typeof phoenixBlockhashLifetime>>;
  readonly startedAtMs: number;
  readonly rpcUrl: string;
};

const WARM_BLOCKHASH_MAX_AGE_MS = 4_000;

export async function warmPhoenixWithdrawalBlockhash(input: PhoenixRpc): Promise<PhoenixWithdrawalBlockhash | null> {
  try {
    const startedAtMs = performance.now();
    const lifetime = await phoenixBlockhashLifetime(input);
    return { lifetime, startedAtMs, rpcUrl: input.rpcUrl };
  } catch {
    // An unavailable warm read leaves the ordinary approval-time path available.
    return null;
  }
}

type PreparationInput = WithdrawalInput & {
  readonly feePayer: string;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly reviewedGross: bigint;
  readonly reviewedFeeBaseUnits: bigint;
  readonly destinationRentLamports?: bigint;
  readonly warmedBlockhash?: PhoenixWithdrawalBlockhash | null;
};

function isQuoteResponse(response: SignedRpcBatchResult<AccountResponse | PhoenixQuoteResponse> | undefined):
  response is Extract<SignedRpcBatchResult<PhoenixQuoteResponse>, { ok: true }> {
  return response?.ok === true && !Array.isArray(response.value?.value);
}

export function concurrentWithdrawalQuote(
  fee: SignedRpcBatchResult<AccountResponse | PhoenixQuoteResponse> | undefined,
  simulation: SignedRpcBatchResult<AccountResponse | PhoenixQuoteResponse> | undefined,
  accountSlot: number,
) {
  if (!isQuoteResponse(fee) || !isQuoteResponse(simulation) || fee.value?.value == null) return null;
  const feeSlot = fee.value.context?.slot ?? 0;
  const simulationSlot = simulation.value?.context?.slot ?? 0;
  return Number.isSafeInteger(accountSlot) && accountSlot > 0 &&
    Number.isSafeInteger(feeSlot) && Number.isSafeInteger(simulationSlot) &&
    feeSlot >= accountSlot && simulationSlot >= accountSlot ? [fee, simulation] as const : null;
}

export async function preparePhoenixWithdrawal(
  targetBalance: bigint | null,
  input: PreparationInput,
  timing?: TradeTimingContext,
) {
  const started = performance.now();
  const exchangeRequest = verifiedPhoenixClient(input.apiOrigin);
  const accountRequest = exchangeRequest.then((exchange) => withdrawalAccountRequest(exchange, input));
  const rentCap = input.destinationRentLamports ?? 0n;
  const rentRequest = rentCap > 0n ? readTokenAccountRent(input) : Promise.resolve(null);
  const withdrawableRequest = targetBalance === null ? Promise.resolve(null)
    : readPhoenixWithdrawableBaseUnits(input.apiOrigin, input.account, input.signal);
  const availableFunds = Promise.all([rentRequest, withdrawableRequest]);
  void availableFunds.catch(() => undefined);

  const amount = input.reviewedGross - input.reviewedFeeBaseUnits;
  const buildInstructions = () => getPhoenixWithdrawalInstructions({
    apiOrigin: input.apiOrigin, owner: input.account, payer: input.feePayer, mint: input.mint, amount,
  });
  const instructions = targetBalance === null && amount > 0n ? buildInstructions() : null;
  // These reads may finish before the validated account snapshot says they are needed.
  void instructions?.catch(() => undefined);
  const warmed = targetBalance === null ? input.warmedBlockhash : undefined;
  const warmAge = warmed == null ? Number.POSITIVE_INFINITY : performance.now() - warmed.startedAtMs;
  const useWarmBlockhash = warmed != null && warmed.rpcUrl === input.rpcUrl &&
    warmAge >= 0 && warmAge < WARM_BLOCKHASH_MAX_AGE_MS && instructions !== null;

  let blockhashStartedAtMs = warmed?.startedAtMs ?? started;
  let lifetime: PhoenixWithdrawalBlockhash['lifetime'] | undefined;
  let snapshot: AccountResponse;
  let transaction: Transaction | undefined;
  let reviewedInstructions: ReturnType<typeof budgetPhoenixInstructions> | undefined;
  let concurrentQuote: ReturnType<typeof concurrentWithdrawalQuote> = null;

  if (useWarmBlockhash) {
    lifetime = warmed.lifetime;
    const [request, withdrawalInstructions] = await Promise.all([accountRequest, instructions]);
    reviewedInstructions = budgetPhoenixInstructions(withdrawalInstructions);
    transaction = withdrawalTransaction(input.feePayer, lifetime.blockhash, reviewedInstructions);
    const [accountReply, feeReply, simulationReply] = await signedSolanaRpcBatch<AccountResponse | PhoenixQuoteResponse>({
      ...input, requests: [request.request, ...phoenixQuoteRequests(transaction, [
        request.traderAddress, request.wallet.toBase58(),
      ])],
    });
    if (accountReply?.ok === false) throw accountReply.error;
    if (!accountReply?.ok || !Array.isArray(accountReply.value?.value)) throw new Error('Withdrawal accounts unavailable.');
    snapshot = accountReply.value as AccountResponse;
    concurrentQuote = concurrentWithdrawalQuote(feeReply, simulationReply, snapshot.context?.slot);
    if (timing !== undefined) logTradeTiming(timing, 'prepare_withdrawal_batch', started, 'ok');
  } else {
    blockhashStartedAtMs = performance.now();
    const blockhash = targetBalance === null ? phoenixBlockhashLifetime(input) : Promise.resolve(undefined);
    const snapshotRequest = accountRequest.then(({ request }) => signedSolanaRpc<AccountResponse>({ ...input, ...request }));
    [snapshot, lifetime] = await Promise.all([snapshotRequest, blockhash]);
    if (timing !== undefined) logTradeTiming(timing, 'prepare_withdrawal_accounts', started, 'ok');
  }

  const [exchange, request, [destinationRent, withdrawable]] = await Promise.all([
    exchangeRequest, accountRequest, availableFunds,
  ]);
  const accounts = decodeWithdrawalAccounts(exchange, request, snapshot);
  const { usdc, canonical, terms } = accounts;
  if (targetBalance !== null && targetBalance <= usdc.amountBaseUnits) return null;
  const fee = terms.feeBaseUnits;
  if (fee !== input.reviewedFeeBaseUnits || amount <= 0n) {
    throw new Error('Phoenix withdrawal fee changed. Review the release again.');
  }
  if (targetBalance !== null && (targetBalance - usdc.amountBaseUnits > amount ||
      withdrawable === null || withdrawable < input.reviewedGross)) {
    throw new Error('Phoenix withdrawable balance changed. Review the release again.');
  }
  if ((!usdc.exists && (destinationRent === null || destinationRent > rentCap)) ||
      !canonical.exists || canonical.amountBaseUnits !== 0n) {
    throw new Error('Phoenix withdrawal accounts need reconciliation before releasing funds.');
  }
  if (terms.queued) throw new Error('Phoenix withdrawals are queued. Try again shortly.');
  if (lifetime === undefined) blockhashStartedAtMs = performance.now();
  const [withdrawalInstructions, confirmedLifetime] = await Promise.all([
    instructions ?? buildInstructions(),
    lifetime ?? phoenixBlockhashLifetime(input),
  ]);
  if (!withdrawalInstructions.some((instruction) => instruction.keys.some(
    ({ pubkey, isWritable }) => isWritable && pubkey.toBase58() === exchange.keys.withdrawQueue,
  ))) throw new Error('The Phoenix transaction uses a different withdrawal queue.');
  reviewedInstructions ??= budgetPhoenixInstructions(withdrawalInstructions);
  transaction ??= withdrawalTransaction(input.feePayer, confirmedLifetime.blockhash, reviewedInstructions);
  const program = exchange.client.pda.getProgramAddress();
  const trader = decodePhoenixCrossTrader(accounts.trader, input.account, program);
  if (trader === null || trader.key !== request.traderAddress) throw new Error('Trading account unavailable.');
  const quoteStartedAtMs = performance.now();
  const [quote, publicSigner] = await Promise.all([
    concurrentQuote === null
      ? quotePhoenixTransaction(transaction, input, [trader.key, usdc.address], accounts.slot)
      : decodePhoenixQuote(concurrentQuote),
    input.publicSigner(),
  ]);
  if (concurrentQuote === null && timing !== undefined) {
    logTradeTiming(timing, 'prepare_withdrawal_quote', quoteStartedAtMs, 'ok');
  }
  const [postTrader, postUsdc] = quote.accounts;
  if (postTrader?.owner !== program || postTrader?.data?.[1] !== 'base64' ||
      postUsdc?.owner !== TOKEN_PROGRAM_ID.toBase58() || postUsdc.data?.[1] !== 'base64') {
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
  return {
    accounts, amount, fee, lifetime: confirmedLifetime, blockhashStartedAtMs,
    quote, publicSigner, transaction, reviewedInstructions,
  };
}

function withdrawalTransaction(
  feePayer: string,
  blockhash: string,
  instructions: ReturnType<typeof budgetPhoenixInstructions>,
) {
  return new Transaction({ feePayer: new PublicKey(feePayer), recentBlockhash: blockhash }).add(...instructions);
}
