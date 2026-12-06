import {
  buildLimitOrderPacketFromMarketParams, buildMarketOrderPacketFromMarketParams, OrderFlags, Side, symbol, type Authority,
} from '@ellipsis-labs/rise';
import { PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { TradeTimingContext } from '@/integrations/observability/tradeTiming';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

import { getPhoenixDepositInstructions } from './phoenixCollateralInstructions';
import { readPhoenixWalletCollateral } from './phoenixDeposit';
import { buildPhoenixIsolatedSetup, selectPhoenixIsolatedAccount } from './phoenixIsolatedMargin';
import {
  fetchPhoenixMarketConfig, fetchPhoenixMarketSnapshots, fetchPhoenixPrice, isPhoenixPriceCurrent,
  phoenixFormatTicks, phoenixMarketAcceptsOrders,
  selectCurrentPhoenixSnapshot, type PhoenixMarketSnapshot,
} from './phoenixMarketData';
import type { PhoenixOrderPlan } from './phoenixOrder';
import type { PhoenixOrderStatus } from './phoenixOrderReconciliation';
import { hasOtherPhoenixMarketExposure, projectPhoenixOpeningRisk } from './phoenixOrderRisk';
import { estimatePhoenixOrderFee, formatDecimal, parseDecimal } from './phoenixOrderValidation';
import { fetchFreshPhoenixPortfolio, phoenixPortfolioFees, type PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { signAndSubmitPhoenixTransaction } from './phoenixTransactionSigner';
import {
  assertReviewedInstructions, isPhoenixActionInProgress, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhash,
  phoenixInstruction, quotePhoenixTransaction,
  PhoenixTransactionSimulationError, unsignedBytes, verifiedPhoenixClient, verifyPhoenixInstructions, withPhoenixAction, type PhoenixRpc,
} from './phoenixTransactions';

const PRICE_DECIMALS = 10;

type OrderInput = {
  readonly account: string;
  readonly apiOrigin: string;
  readonly feePayer: string;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly signer: GatewayRequestSigner;
  readonly signal?: AbortSignal;
};

export type PhoenixOrderSubmission = {
  readonly orderId: string;
  readonly orderStatus: PhoenixOrderStatus | 'accepted';
  readonly traceId: string;
};

export type PhoenixCancellationResult = {
  readonly orderStatus: PhoenixOrderStatus | null;
  readonly status: 'cancelled' | 'not_cancelled' | 'pending' | 'terminal';
  readonly traceId: string;
};

export class PhoenixCommandPendingError extends Error {
  constructor(message: string, readonly traceId: string) {
    super(message);
    this.name = 'PhoenixCommandPendingError';
  }
}

type OrderDraft = Omit<OrderInput, 'publicSigner'> & { readonly plan: PhoenixOrderPlan };
type MarketMarkReader = { readonly readMarketMark?: () => PhoenixMarketSnapshot };

export async function previewFundedPhoenixOrder(input: OrderDraft & MarketMarkReader & {
  readonly portfolio: PhoenixPortfolioSnapshot;
}): Promise<PhoenixOrderPlan> {
  const { instructions, reviewedRent } = await orderInstructions(input, input.portfolio);
  const { feeLamports } = await quoteOrder(input, instructions, input.plan.expiresAtMs, reviewedRent, true);
  return { ...input.plan, networkFeeLamports: feeLamports };
}

export async function submitPhoenixOrder(input: OrderInput & MarketMarkReader & {
  readonly intentStartedAtMs: number;
  readonly plan: PhoenixOrderPlan;
}): Promise<PhoenixOrderSubmission> {
  const { plan } = input;
  const signature = await submit(input, () => orderInstructions(input), plan.clientOrderId, plan.traceId,
    plan.expiresAtMs, plan.networkFeeLamports, {
      provider: 'phoenix', action: plan.action, intentStartedAtMs: input.intentStartedAtMs, traceId: plan.traceId,
    });
  // A confirmation lands the IOC instruction. The venue history remains authoritative about fills.
  return { orderId: signature, orderStatus: 'accepted', traceId: plan.traceId };
}

async function orderInstructions(input: OrderDraft & MarketMarkReader, previewPortfolio?: PhoenixPortfolioSnapshot) {
  const { plan } = input;
  const isolated = plan.isolated;
  if (plan.owner !== undefined && plan.owner !== input.account) throw new Error('Review the order for your active wallet.');
  const topUp = plan.walletFunding?.amountBaseUnits ?? 0n;
  if (plan.walletFunding !== undefined && (input.account !== input.feePayer ||
      input.account !== plan.walletFunding.owner || plan.reduceOnly || topUp <= 0n)) {
    throw new Error('The reviewed funding wallet changed.');
  }
  if (plan.triggerPrice !== null ||
      plan.stopLoss !== null || plan.takeProfit !== null || (isolated === null) !== (plan.marginMode === 'cross') ||
      (plan.orderType !== 'market' && plan.orderType !== 'limit')) {
    throw new Error('This Phoenix order type is unavailable.');
  }
  if (Date.now() >= plan.expiresAtMs) throw new Error('The order quote expired. Review it again.');

  const mark = input.readMarketMark?.();
  const now = Date.now();
  const recentMark = mark?.venueRef === plan.symbol && isPhoenixPriceCurrent(mark, now) &&
    now - mark.pricePublishedAtMs < 5_000;
  const [{ client, keys, usdcMint }, polled, portfolio, market] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin),
    recentMark ? mark : fetchPhoenixPrice(input.apiOrigin, plan.symbol, input.signal),
    previewPortfolio !== undefined && now - previewPortfolio.fetchedAtMs < 5_000
      ? previewPortfolio
      : fetchFreshPhoenixPortfolio(input.apiOrigin, input.account, input.signal),
    fetchPhoenixMarketConfig(input.apiOrigin, plan.symbol),
  ]);
  const fresh = selectCurrentPhoenixSnapshot(plan.symbol, input.readMarketMark?.() ?? null, polled);
  const tier = market.leverageTiers[0];
  const reviewedMarket = portfolio.riskContext?.markets.get(plan.symbol);
  if (!portfolio.initialized || market.symbol !== plan.symbol || !phoenixMarketAcceptsOrders(market) ||
      fresh === null || (market.isolatedOnly && isolated === null) || tier?.maxLeverage !== plan.maxLeverage ||
      reviewedMarket?.baseLotsDecimals !== market.baseLotsDecimals || reviewedMarket.tickSize !== market.tickSize ||
      reviewedMarket.marketPubkey !== market.marketPubkey) {
    throw new Error('The Phoenix account or market changed. Review the order again.');
  }
  const fee = estimatePhoenixOrderFee(plan.notionalBaseUnits, plan.orderType, phoenixPortfolioFees(portfolio, market));
  if (fee > plan.estimatedFeeBaseUnits) {
    throw new Error('The Phoenix trading fee changed. Review the order again.');
  }
  if (plan.reduceOnly) {
    const current = portfolio.positions.find((position) =>
      position.symbol === plan.symbol && position.side === plan.side &&
      position.subaccountIndex === (isolated?.subaccountIndex ?? 0));
    if (!current || current.positionSequenceNumber !== plan.positionSequenceNumber ||
        parseDecimal(current.amount, PRICE_DECIMALS) !== parseDecimal(plan.amount, PRICE_DECIMALS)) {
      throw new Error('Your position changed. Review the close again.');
    }
  } else if (isolated !== null) {
    const next = selectPhoenixIsolatedAccount(portfolio, plan.symbol);
    if (next.subaccountIndex !== isolated.subaccountIndex || (next.account === undefined) !== isolated.needsRegistration ||
        isolated.rentLamports === null || isolated.transferBaseUnits !== plan.collateralBaseUnits ||
        isolated.transferBaseUnits > parseDecimal(portfolio.availableToIsolate, 6) + topUp ||
        portfolio.positions.some((row) => row.symbol === plan.symbol &&
          row.subaccountIndex === isolated.subaccountIndex && row.side !== plan.side)) {
      throw new Error('The Phoenix isolated balance or account changed. Review the order again.');
    }
  } else {
    const available = parseDecimal(portfolio.availableToSpend, 6) + topUp;
    if (available < plan.collateralBaseUnits + fee) {
      throw new Error('The available balance changed. Review the order again.');
    }
  }

  const side = plan.signedSide === 'bid' ? Side.Bid : Side.Ask;
  const reviewedMark = parseDecimal(plan.markPrice, PRICE_DECIMALS);
  const slippage = parseDecimal(plan.slippagePercent, 2);
  const bound = reviewedMark * (side === Side.Bid ? 10_000n + slippage : 10_000n - slippage) / 10_000n;
  if (plan.orderType === 'market' &&
      (side === Side.Bid ? fresh.price.baseUnits > bound : fresh.price.baseUnits < bound)) {
    throw new Error('The mark price moved beyond the reviewed limit. Review the order again.');
  }
  const tick = parseDecimal(phoenixFormatTicks(1n, market), PRICE_DECIMALS);
  if (tick <= 0n) throw new Error('Phoenix price precision is unavailable.');
  // Round toward the user's bound so a sell floor cannot decrease on conversion to ticks.
  const priceLimit = side === Side.Bid ? bound / tick * tick : (bound + tick - 1n) / tick * tick;
  const orderPrice = plan.orderType === 'market' ? priceLimit : parseDecimal(plan.orderPrice!, PRICE_DECIMALS);
  const lot = 10n ** BigInt(PRICE_DECIMALS - market.baseLotsDecimals);
  const amount = parseDecimal(plan.amount, PRICE_DECIMALS);
  if (amount <= 0n || amount % lot !== 0n || amount / lot > BigInt(tier.maxSizeBaseLots) ||
      orderPrice <= 0n || orderPrice % tick !== 0n) {
    throw new Error('The Phoenix size or price rules changed. Review the order again.');
  }
  if (!plan.reduceOnly) {
    const otherSnapshots = isolated === null && hasOtherPhoenixMarketExposure(portfolio, plan.symbol)
      ? await fetchPhoenixMarketSnapshots(input.apiOrigin)
      : undefined;
    projectPhoenixOpeningRisk({
      amountBaseUnits: amount, estimatedFeeBaseUnits: fee, isolated, otherSnapshots, portfolio,
      side: plan.side, sizingPriceBaseUnits: plan.orderType === 'market' ? fresh.price.baseUnits : orderPrice,
      snapshot: fresh, symbol: plan.symbol,
      walletFundingBaseUnits: topUp,
    });
  }
  const clientOrderId = BigInt(`0x${plan.clientOrderId.replaceAll('-', '')}`);
  const authority = input.account as Authority;
  const subaccountIndex = isolated?.subaccountIndex ?? 0;
  const inputs = { authority, traderPdaIndex: 0, traderSubaccountIndex: subaccountIndex, symbol: symbol(plan.symbol) };
  const checkedPacket = <T extends { numBaseLots: bigint; priceInTicks: bigint | null }>(packet: T): T => {
    if (packet.numBaseLots !== amount / lot || packet.priceInTicks !== orderPrice / tick) {
      throw new Error('Phoenix order precision changed. Review the order again.');
    }
    return packet;
  };
  const ix = plan.orderType === 'market'
    ? await client.ixs.buildPlaceMarketOrder({
        ...inputs,
        orderPacket: checkedPacket(buildMarketOrderPacketFromMarketParams({
          side,
          baseUnits: plan.amount,
          minBaseUnitsToFill: plan.amount,
          priceLimitUsd: formatDecimal(priceLimit, PRICE_DECIMALS),
          clientOrderId,
          orderFlags: plan.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None,
        }, market)),
      })
    : await client.ixs.buildPlaceLimitOrder({
        ...inputs,
        orderPacket: checkedPacket(buildLimitOrderPacketFromMarketParams({
          side, baseUnits: plan.amount,
          priceUsd: plan.orderPrice!, clientOrderId,
        }, market)),
      });

  const traderAddress = await client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex });
  if (!ix.accounts.some(({ address }) => address === market.marketPubkey) ||
      !ix.accounts.some(({ address }) => address === traderAddress)) {
    throw new Error('The Phoenix order market did not match the reviewed market.');
  }
  const instructions: TransactionInstruction[] = [];
  if (plan.walletFunding !== undefined) {
    const config = readAppConfig();
    if (!config.ok) throw new Error('Trading configuration is unavailable.');
    const rpc = { ...input, rpcUrl: config.value.api.rpcUrl };
    const [{ from: wallet, to: collateral }, deposit] = await Promise.all([
      readPhoenixWalletCollateral({ ...rpc, owner: input.account, mint: usdcMint }, keys.canonicalMint),
      getPhoenixDepositInstructions({ ...input, owner: input.account, payer: input.feePayer, mint: usdcMint, amount: topUp }),
    ]);
    const available = parseDecimal(isolated === null ? portfolio.availableToSpend : portfolio.availableToIsolate, 6);
    const required = plan.collateralBaseUnits + (isolated === null ? plan.estimatedFeeBaseUnits : 0n);
    if (wallet.amountBaseUnits < topUp || required - available !== topUp ||
        (!collateral.exists && await readTokenAccountRent(rpc) > plan.walletFunding.rentLamports)) {
      throw new Error('Funding changed. Review the order again.');
    }
    instructions.push(...deposit);
  }
  if (isolated?.needsRegistration) {
    const setup = await buildPhoenixIsolatedSetup({ ...input, client, subaccountIndex });
    instructions.push(...setup.instructions);
  }
  if (isolated !== null && !plan.reduceOnly) {
    const transfer = await client.ixs.buildTransferCollateral({
      authority, traderPdaIndex: 0, srcSubaccountIndex: 0, dstSubaccountIndex: subaccountIndex,
      amount: isolated.transferBaseUnits,
    });
    instructions.push(phoenixInstruction(transfer));
  }
  instructions.push(phoenixInstruction(ix));
  if (isolated !== null && plan.reduceOnly) {
    const release = await client.ixs.buildTransferCollateralChildToParent({
      authority, traderPdaIndex: 0, childSubaccountIndex: subaccountIndex,
    });
    instructions.push(phoenixInstruction(release));
  }
  const reviewedRent = isolated?.needsRegistration && isolated.rentLamports !== null
    ? { address: traderAddress, maxLamports: isolated.rentLamports }
    : undefined;
  return { instructions, reviewedRent };
}

export async function cancelPhoenixOrder(input: OrderInput & {
  readonly clientOrderId: string | null;
  readonly orderId: string;
  readonly symbol: string;
}): Promise<PhoenixCancellationResult> {
  const traceId = Crypto.randomUUID();
  const [portfolio, { client }] = await Promise.all([
    fetchFreshPhoenixPortfolio(input.apiOrigin, input.account, input.signal),
    verifiedPhoenixClient(input.apiOrigin),
  ]);
  const order = portfolio.orders.find((row) => row.orderId === input.orderId && row.symbol === input.symbol);
  if (!order) return { orderStatus: null, status: 'terminal', traceId };
  const ix = await client.ixs.buildCancelOrdersById({
    authority: input.account as Authority,
    symbol: symbol(order.symbol),
    traderPdaIndex: 0,
    traderSubaccountIndex: order.subaccountIndex,
    orders: [{ priceInTicks: order.priceTicks, orderSequenceNumber: order.orderId }],
  });
  try {
    await submit(input, () => ({ instructions: [phoenixInstruction(ix)] }), traceId, traceId, Date.now() + 30_000);
  } catch (cause) {
    if (cause instanceof PhoenixCommandPendingError) return { orderStatus: null, status: 'pending', traceId };
    throw cause;
  }
  return { orderStatus: 'cancelled', status: 'cancelled', traceId };
}

async function submit(
  input: OrderInput,
  prepare: () => {
    readonly instructions: readonly TransactionInstruction[];
    readonly reviewedRent?: { readonly address: string; readonly maxLamports: bigint } | undefined;
  } | ReturnType<typeof orderInstructions>,
  idempotencyKey: string,
  traceId: string,
  expiresAtMs: number,
  reviewedFeeLamports?: bigint,
  tradeTiming?: TradeTimingContext,
): Promise<string> {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  return withPhoenixAction(input.account, async () => {
    try {
      const rpc = { ...input, rpcUrl: config.value.api.rpcUrl };
      const preparation = Promise.all([
        prepare(),
        phoenixBlockhash(rpc),
        input.publicSigner(),
      ]);
      // These are read-only, but recovery can settle a stored signature and must finish under this lock.
      void preparation.catch(() => undefined);
      const recovery = await reconcilePendingTradeAction({ ...rpc, owner: input.account, provider: 'phoenix' });
      if (recovery === 'pending' || recovery === 'indexing') {
        throw new Error('A previous Phoenix action is still settling.');
      }
      const [prepared, recentBlockhash, publicSigner] = await preparation;
      // A recovered fill can change collateral and risk while the parallel reads are in progress.
      const { instructions, reviewedRent } = recovery === 'confirmed' ? await prepare() : prepared;

      const { unsignedTransaction, feeLamports } = await quoteOrder(
        input, instructions, expiresAtMs, reviewedRent, false, recentBlockhash,
      );
      if (reviewedFeeLamports !== undefined && feeLamports > reviewedFeeLamports) {
        throw new Error('The network fee changed. Review the order again.');
      }
      const result = await signAndSubmitPhoenixTransaction({
        operation: 'phoenix_order',
        feePayerAddress: input.feePayer,
        idempotencyKey,
        tradingOwnerAddress: input.account,
        publicSigner,
        requestSigner: input.signer,
        rpcUrl: rpc.rpcUrl,
        ...(tradeTiming === undefined ? {} : { tradeTiming }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        unsignedTransaction,
        verifyTransaction: (tx) => {
          if (Date.now() >= expiresAtMs) throw new Error('The quote expired. Review it again.');
          assertReviewedInstructions(tx, input.feePayer, instructions);
        },
        onSigned: (signature, signedTransactionBase64) => {
          if (Date.now() >= expiresAtMs) throw new Error('The quote expired. Review it again.');
          return writePendingTradeAction({
            amountBaseUnits: '0',
            expiresAtMs,
            idempotencyKey,
            kind: 'phoenix-order',
            owner: input.account,
            provider: 'phoenix',
            signature,
            signedTransactionBase64,
            updatedAtMs: Date.now(),
            version: 1,
          });
        },
        onSubmissionRejected: () => removePendingTradeAction(input.account, 'phoenix'),
      });
      if (result.status === 'confirmed') {
        await removePendingTradeAction(input.account, 'phoenix');
        return result.signature;
      }
      throw new PhoenixCommandPendingError('The Phoenix transaction was submitted. Check its status before trying again.', traceId);
    } catch (cause) {
      if (cause instanceof TransactionSigningError && cause.code === 'transaction_failed') {
        await removePendingTradeAction(input.account, 'phoenix');
        throw cause;
      }
      const pending = await readPendingTradeAction(input.account, 'phoenix');
      if (pending?.kind === 'phoenix-order' && pending.idempotencyKey === idempotencyKey) {
        throw new PhoenixCommandPendingError('The Phoenix transaction is still being checked.', traceId);
      }
      throw cause;
    }
  });
}

async function quoteOrder(
  input: Omit<OrderInput, 'publicSigner'>,
  instructions: readonly TransactionInstruction[],
  expiresAtMs: number,
  reviewedRent?: { readonly address: string; readonly maxLamports: bigint },
  combined = false,
  recentBlockhash?: string,
) {
  if (Date.now() >= expiresAtMs || input.signal?.aborted) throw new Error('The quote expired. Review it again.');
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  const rpc = { ...input, rpcUrl: config.value.api.rpcUrl };
  verifyPhoenixInstructions(instructions, [input.account, input.feePayer]);
  const transaction = new Transaction({
    feePayer: new PublicKey(input.feePayer), recentBlockhash: recentBlockhash ?? await phoenixBlockhash(rpc),
  }).add(...instructions);
  let unsignedTransaction: Uint8Array;
  try {
    unsignedTransaction = unsignedBytes(transaction);
  } catch (cause) {
    if (combined && cause instanceof Error && /too large|overruns/i.test(cause.message)) {
      throw new Error('Order exceeds Solana limits.');
    }
    throw cause;
  }
  const { feeLamports, accountLamports } = await quotePhoenixTransaction(
    transaction, rpc, reviewedRent === undefined ? [] : [reviewedRent.address],
  ).catch((cause: unknown) => {
    if (combined && cause instanceof PhoenixTransactionSimulationError && cause.exceedsComputeBudget) {
      throw new Error('Order exceeds Solana limits.');
    }
    throw cause;
  });
  if (reviewedRent !== undefined && (accountLamports[0] == null || accountLamports[0] > reviewedRent.maxLamports)) {
    throw new Error('The Phoenix account rent changed. Review the order again.');
  }
  if (feeLamports > PHOENIX_NETWORK_FEE_CAP_LAMPORTS || Date.now() >= expiresAtMs || input.signal?.aborted) {
    throw new Error('The Solana fee or quote changed. Review the order again.');
  }
  return { unsignedTransaction, feeLamports };
}

export async function recoverPhoenixSubmission(input: PhoenixRpc & {
  readonly account: string;
}): Promise<{
  readonly clientOrderId: string;
  readonly signature: string;
  readonly status: 'confirmed' | 'failed' | 'expired';
} | null> {
  if (isPhoenixActionInProgress(input.account)) return null;
  const pending = await readPendingTradeAction(input.account, 'phoenix');
  if ((pending?.kind !== 'phoenix-order' && pending?.kind !== 'phoenix-registration') ||
      isPhoenixActionInProgress(input.account)) return null;
  return withPhoenixAction(input.account, async () => {
    const result: { order?: { clientOrderId: string; signature: string } } = {};
    const status = await reconcilePendingTradeAction({
      ...input, owner: input.account, provider: 'phoenix',
      onRecord: (record) => {
        if (record.kind === 'phoenix-order') {
          result.order = { clientOrderId: record.idempotencyKey, signature: record.signature };
        }
      },
    }).catch((cause: unknown) => {
      if (cause instanceof TransactionSigningError && cause.code === 'transaction_failed') return 'failed' as const;
      throw cause;
    });
    return result.order !== undefined && (status === 'confirmed' || status === 'failed' || status === 'expired')
      ? { ...result.order, status } : null;
  });
}
