import {
  buildLimitOrderPacketFromMarketParams, buildMarketOrderPacketFromMarketParams, OrderFlags, Side, symbol, type Authority,
} from '@ellipsis-labs/rise';
import { base58 } from '@scure/base';
import type { TransactionInstruction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { logTradeTiming, type TradeTimingContext } from '@/integrations/observability/tradeTiming';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import { hasFreshTransactionPreflight } from '@/integrations/solana/signedLegacyTransaction';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

import { getPhoenixDepositInstructions } from './phoenixCollateralInstructions';
import { readPhoenixWalletCollateral } from './phoenixDeposit';
import { assertPhoenixOpeningAccount, buildPhoenixIsolatedSetup } from './phoenixIsolatedMargin';
import {
  fetchPhoenixMarketConfig, fetchPhoenixPrice, isPhoenixPriceCurrent,
  phoenixFormatTicks, phoenixMarketAcceptsOrders,
  selectCurrentPhoenixSnapshot, type PhoenixMarketSnapshot,
} from './phoenixMarketData';
import type { PhoenixOrderPlan } from './phoenixOrder';
import type { PhoenixOrderStatus } from './phoenixOrderReconciliation';
import { projectPhoenixOpeningRisk, readPhoenixCrossMarks } from './phoenixOrderRisk';
import { estimatePhoenixOrderFee, formatDecimal, parseDecimal, PhoenixCommandPendingError } from './phoenixOrderValidation';
import { fetchFreshPhoenixPortfolio, phoenixPortfolioFees, type PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { fetchPhoenixExecutionBook, phoenixMarketPriceLimit, readPhoenixExecutionBook } from './phoenixPublicMarket';
import { signAndSubmitPhoenixTransaction } from './phoenixTransactionSigner';
import {
  assertReviewedClosePosition, assertReviewedMarketDepth, assertReviewedOpenPosition, isPhoenixPreflightCurrent,
  quotePhoenixOrderTransaction, refreshReviewedPhoenixBlockhash, verifyPhoenixSignedOrder, type PhoenixRentAccount,
} from './phoenixOrderPreflight';
import { buildPhoenixProtectionInstructions, phoenixProtectionPrices, readPhoenixProtection } from './phoenixProtectionInstructions';
import { supportsPhoenixOneTap, verifyOrderDelegate } from './phoenixPositionAuthority';
import { watchPhoenixOrder } from './phoenixOrderTracking';
import { phoenixTraderRevision } from './phoenixTraderLive';
import {
  assertReviewedInstructions, phoenixBlockhashLifetime,
  phoenixInstruction, verifiedPhoenixClient, withPhoenixAction,
} from './phoenixTransactions';

const PRICE_DECIMALS = 10;

type OrderInput = {
  readonly account: string;
  readonly apiOrigin: string;
  readonly feePayer: string;
  readonly positionAuthority?: string;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
  readonly signer: GatewayRequestSigner;
  readonly signal?: AbortSignal;
};

export type PhoenixOrderSubmission = {
  readonly orderId: string;
  readonly orderStatus: PhoenixOrderStatus | 'accepted' | 'submitted';
  readonly traceId: string;
};

export type PhoenixCancellationResult = {
  readonly orderStatus: PhoenixOrderStatus | null;
  readonly status: 'cancelled' | 'not_cancelled' | 'pending' | 'terminal';
  readonly traceId: string;
};

export { PhoenixCommandPendingError } from './phoenixOrderValidation';

type OrderDraft = Omit<OrderInput, 'publicSigner'> & { readonly plan: PhoenixOrderPlan };
type MarketMarkReader = { readonly readMarketMark?: () => PhoenixMarketSnapshot };

export type PhoenixPreparedOrder = Awaited<ReturnType<typeof preparePhoenixOrderExecution>>;

export async function preparePhoenixOrderExecution(input: OrderDraft & MarketMarkReader & {
  readonly portfolio?: PhoenixPortfolioSnapshot;
}) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  const revision = phoenixTraderRevision(input.apiOrigin, input.account);
  const verifiedUnsignedAtMs = performance.now();
  const [order, lifetime] = await Promise.all([
    orderInstructions(input, input.plan.reduceOnly ? input.portfolio : undefined),
    phoenixBlockhashLifetime({ ...input, rpcUrl: config.value.api.rpcUrl }),
  ]);
  const quote = await quotePhoenixOrderTransaction({ ...input, rpcUrl: config.value.api.rpcUrl }, order.instructions,
    input.plan.expiresAtMs, order.rentAccounts, input.plan.reduceOnly ? 0n : 'estimate', lifetime.blockhash);
  return {
    ...quote, ...lifetime, account: input.account, payer: input.feePayer, origin: input.apiOrigin, revision, verifiedUnsignedAtMs,
    plan: { ...input.plan, risk: order.risk, networkFeeLamports: quote.feeLamports, setupRentLamports: quote.rentLamports,
      ...(order.stopLossLimit === null ? {} : { stopLossLimit: order.stopLossLimit }) },
    validUntilMs: Math.min(Date.now() + 8_000, input.plan.expiresAtMs),
  };
}

export function isPhoenixPreparedOrderCurrent(prepared: PhoenixPreparedOrder, live: PhoenixMarketSnapshot, validUntilMs = prepared.validUntilMs) {
  return isPhoenixPreflightCurrent({ ...prepared, validUntilMs }, live, phoenixTraderRevision(prepared.origin, prepared.account));
}

export async function submitPhoenixOrder(input: OrderInput & MarketMarkReader & {
  readonly intentStartedAtMs: number;
  readonly plan: PhoenixOrderPlan;
  readonly portfolio?: PhoenixPortfolioSnapshot | undefined;
  readonly prepared?: PhoenixPreparedOrder | undefined;
}): Promise<PhoenixOrderSubmission> {
  const { plan } = input;
  const result = await submitPhoenixCommand(input, (forceFresh) => orderInstructions(input, forceFresh ? undefined : input.portfolio),
    plan.clientOrderId, plan.traceId,
    plan.expiresAtMs, plan.networkFeeLamports, { plan, prepared: input.prepared, readMarketMark: input.readMarketMark, timing: {
      provider: 'phoenix', action: plan.action, intentStartedAtMs: input.intentStartedAtMs, traceId: plan.traceId,
    } });
  return { orderId: result.signature, orderStatus: result.status === 'confirmed' ? 'accepted' : 'submitted', traceId: plan.traceId };
}

async function orderInstructions(input: OrderDraft & MarketMarkReader, previewPortfolio?: PhoenixPortfolioSnapshot) {
  const { plan } = input;
  const isolated = plan.isolated;
  const delegate = input.positionAuthority;
  if (delegate !== undefined && (delegate !== input.feePayer || delegate === input.account || !supportsPhoenixOneTap(plan))) {
    throw new Error('Review this trade in your wallet.');
  }
  if (plan.owner !== undefined && plan.owner !== input.account) throw new Error('Review the order for your active wallet.');
  const topUp = plan.walletFunding?.amountBaseUnits ?? 0n;
  if (plan.walletFunding !== undefined && (input.account !== input.feePayer ||
      input.account !== plan.walletFunding.owner || plan.reduceOnly || topUp <= 0n)) {
    throw new Error('The reviewed funding wallet changed.');
  }
  if (plan.triggerPrice !== null ||
      (isolated === null) !== (plan.marginMode === 'cross') ||
      (plan.orderType !== 'market' && plan.orderType !== 'limit')) {
    throw new Error('This Phoenix order type is unavailable.');
  }
  if (Date.now() >= plan.expiresAtMs) throw new Error('The order quote expired. Review it again.');

  const mark = input.readMarketMark?.();
  const now = Date.now();
  const recentMark = mark?.venueRef === plan.symbol && isPhoenixPriceCurrent(mark, now) &&
    now - mark.pricePublishedAtMs < 5_000;
  const [{ client, keys, usdcMint }, polled, portfolio, market, book] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin),
    recentMark ? mark : fetchPhoenixPrice(input.apiOrigin, plan.symbol, input.signal),
    previewPortfolio !== undefined && now - previewPortfolio.fetchedAtMs < 5_000
      ? previewPortfolio
      : fetchFreshPhoenixPortfolio(input.apiOrigin, input.account, input.signal),
    fetchPhoenixMarketConfig(input.apiOrigin, plan.symbol),
    plan.orderType === 'market' ? fetchPhoenixExecutionBook(input.apiOrigin, plan.symbol, input.signal) : null,
    delegate === undefined ? null : verifyOrderDelegate(input, delegate),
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
  const reducing = plan.positionChange?.kind === 'reduce' || plan.positionChange?.kind === 'close';
  if (!plan.reduceOnly) assertReviewedOpenPosition(plan, portfolio);
  if (plan.reduceOnly) {
    assertReviewedClosePosition(plan, portfolio);
  } else if (isolated !== null) {
    if (isolated.rentLamports === null || isolated.transferBaseUnits !== (reducing ? 0n : plan.collateralBaseUnits) ||
        isolated.transferBaseUnits > parseDecimal(portfolio.availableToIsolate, 6) + topUp) {
      throw new Error('The Phoenix isolated balance or account changed. Review the order again.');
    }
  } else if (!reducing) {
    const available = parseDecimal(portfolio.availableToSpend, 6) + topUp;
    if (available < plan.collateralBaseUnits) {
      throw new Error('The available balance changed. Review the order again.');
    }
  }

  const side = plan.signedSide === 'bid' ? Side.Bid : Side.Ask;
  const tick = parseDecimal(phoenixFormatTicks(1n, market), PRICE_DECIMALS);
  if (tick <= 0n) throw new Error('Phoenix price precision is unavailable.');
  const orderPrice = parseDecimal((plan.orderType === 'market' ? plan.marketPriceLimit : plan.orderPrice) ?? '', PRICE_DECIMALS);
  if (book !== null) {
    const reference = parseDecimal((plan.reduceOnly ? plan.markPrice : plan.bookPrice) ?? '', PRICE_DECIMALS);
    if (orderPrice !== phoenixMarketPriceLimit(reference, parseDecimal(plan.slippagePercent, 2), plan.signedSide, tick)) {
      throw new Error('The Phoenix execution limit changed.');
    }
    const current = readPhoenixExecutionBook(input.apiOrigin, plan.symbol);
    if (current === null) throw new Error('The Phoenix order book is stale.');
    assertReviewedMarketDepth(plan, current);
  }
  const lot = 10n ** BigInt(PRICE_DECIMALS - market.baseLotsDecimals);
  const amount = parseDecimal(plan.amount, PRICE_DECIMALS);
  if (amount <= 0n || amount % lot !== 0n || amount / lot > BigInt(tier.maxSizeBaseLots) ||
      orderPrice <= 0n || orderPrice % tick !== 0n) {
    throw new Error('The Phoenix size or price rules changed. Review the order again.');
  }
  const risk = plan.reduceOnly ? null : projectPhoenixOpeningRisk({
    amountBaseUnits: amount, estimatedFeeBaseUnits: fee, isolated, portfolio, reducing,
    side: plan.side, sizingPriceBaseUnits: orderPrice, snapshot: fresh, symbol: plan.symbol,
    walletTopUpBaseUnits: topUp,
    ...(isolated === null ? { otherMarks: await readPhoenixCrossMarks(input.apiOrigin, portfolio, plan.symbol, input.signal) } : {}),
  });
  const clientOrderId = BigInt(`0x${plan.clientOrderId.replaceAll('-', '')}`);
  const authority = input.account as Authority;
  const subaccountIndex = isolated?.subaccountIndex ?? 0;
  const inputs = { authority, traderPdaIndex: 0, traderSubaccountIndex: subaccountIndex, symbol: symbol(plan.symbol),
    ...(delegate === undefined ? {} : { positionAuthority: delegate as Authority }) };
  const flags = plan.reduceOnly || reducing ? OrderFlags.ReduceOnly : OrderFlags.None;
  const checkedPacket = <T extends { numBaseLots: bigint; priceInTicks: bigint | null; side: Side;
    orderFlags: OrderFlags; minBaseLotsToFill?: bigint }>(packet: T): T => {
    if (packet.numBaseLots !== amount / lot || packet.priceInTicks !== orderPrice / tick ||
        packet.side !== side || packet.orderFlags !== flags ||
        (plan.orderType === 'market' && packet.minBaseLotsToFill !== packet.numBaseLots)) {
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
          priceLimitUsd: formatDecimal(orderPrice, PRICE_DECIMALS),
          clientOrderId,
          orderFlags: flags,
        }, market)),
      })
    : await client.ixs.buildPlaceLimitOrder({
        ...inputs,
        orderPacket: checkedPacket(buildLimitOrderPacketFromMarketParams({
          side, baseUnits: plan.amount,
          priceUsd: plan.orderPrice!, clientOrderId, orderFlags: flags,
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
    const required = plan.collateralBaseUnits;
    if (wallet.amountBaseUnits < topUp || required > available + topUp ||
        (!collateral.exists && await readTokenAccountRent(rpc) > plan.walletFunding.rentLamports)) {
      throw new Error('Funding changed. Review the order again.');
    }
    instructions.push(...deposit);
  }
  if (isolated?.needsRegistration) {
    const setup = await buildPhoenixIsolatedSetup({ ...input, client, subaccountIndex });
    instructions.push(...setup.instructions);
  }
  if (isolated !== null && isolated.transferBaseUnits > 0n) {
    const transfer = await client.ixs.buildTransferCollateral({
      authority, traderPdaIndex: 0, srcSubaccountIndex: 0, dstSubaccountIndex: subaccountIndex,
      amount: isolated.transferBaseUnits,
    });
    instructions.push(phoenixInstruction(transfer));
  }
  instructions.push(phoenixInstruction(ix));
  const rentAccounts: PhoenixRentAccount[] = isolated?.needsRegistration && isolated.rentLamports !== null
    ? [{ address: traderAddress, maxLamports: isolated.rentLamports }] : [];
  let stopLossLimit: string | null = null;
  if (plan.takeProfit !== null || plan.stopLoss !== null) {
    if (plan.reduceOnly || plan.orderType !== 'market') throw new Error('TP/SL needs a market entry.');
    const config = readAppConfig();
    if (!config.ok) throw new Error('Trading configuration is unavailable.');
    const protection = { ...input, rpcUrl: config.value.api.rpcUrl, client, market, subaccountIndex, side: plan.side };
    const state = await readPhoenixProtection(protection, plan.positionChange?.previous.positionSequenceNumber);
    if (state.current !== undefined && plan.positionChange?.kind !== 'increase') {
      throw new Error('Edit TP/SL after the trade.');
    }
    const prices = phoenixProtectionPrices({ takeProfit: plan.takeProfit?.stopPrice ?? '', stopLoss: plan.stopLoss?.stopPrice ?? '' }, market, plan.side, fresh);
    const bracket = await buildPhoenixProtectionInstructions({ ...protection, state, prices });
    stopLossLimit = bracket.stopLossLimit;
    if (plan.stopLossLimit !== undefined && stopLossLimit !== plan.stopLossLimit) throw new Error('Stop-loss limit changed. Review again.');
    instructions.push(...bracket.instructions);
    if (bracket.rentAddress !== null) rentAccounts.push({ address: bracket.rentAddress });
  }
  if (isolated !== null && (plan.reduceOnly || plan.positionChange?.kind === 'close')) {
    const release = await client.ixs.buildTransferCollateralChildToParent({
      authority, traderPdaIndex: 0, childSubaccountIndex: subaccountIndex,
    });
    instructions.push(phoenixInstruction(release));
  }
  return { instructions, rentAccounts, risk, stopLossLimit };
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
    await submitPhoenixCommand(input, () => ({ instructions: [phoenixInstruction(ix)] }), traceId, traceId, Date.now() + 30_000);
  } catch (cause) {
    if (cause instanceof PhoenixCommandPendingError) return { orderStatus: null, status: 'pending', traceId };
    throw cause;
  }
  return { orderStatus: 'cancelled', status: 'cancelled', traceId };
}

export async function submitPhoenixCommand(
  input: OrderInput & { readonly refundSigner?: GatewayRequestSigner; readonly delegation?: 'enable' | 'revoke' },
  prepare: (forceFresh: boolean) => {
    readonly instructions: readonly TransactionInstruction[];
    readonly rentAccounts?: readonly PhoenixRentAccount[];
  } | Promise<{ readonly instructions: readonly TransactionInstruction[]; readonly rentAccounts?: readonly PhoenixRentAccount[] }>,
  idempotencyKey: string,
  traceId: string,
  expiresAtMs: number,
  reviewedFeeLamports?: bigint,
  order?: {
    readonly plan: PhoenixOrderPlan;
    readonly prepared?: PhoenixPreparedOrder | undefined;
    readonly readMarketMark?: MarketMarkReader['readMarketMark'];
    readonly timing: TradeTimingContext;
  },
  checkBeforeBroadcast?: () => Promise<void>,
) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  return withPhoenixAction(input.account, async () => {
    try {
      const preparationStartedAt = performance.now();
      const rpc = { ...input, rpcUrl: config.value.api.rpcUrl, traceId };
      const candidate = order?.prepared;
      const prepared = candidate?.plan === order?.plan && candidate?.account === input.account &&
        candidate.payer === input.feePayer && candidate.origin === input.apiOrigin ? candidate : undefined;
      const opening = order?.plan.action === 'open' ? order.plan : null;
      const readMarketMark = order?.readMarketMark;
      const readRevision = () => phoenixTraderRevision(input.apiOrigin, input.account);
      const revision = order === undefined ? null : readRevision();
      const delegatedOrder = order !== undefined && input.positionAuthority !== undefined;
      const singleAuthority = delegatedOrder || (input.account === input.feePayer && input.refundSigner === undefined);
      const delegate = input.positionAuthority ?? (input.refundSigner === undefined
        ? undefined : base58.encode(input.refundSigner.publicKey));
      const fresh = (forceFresh: boolean) => {
        const startedAtMs = performance.now();
        return Promise.all([prepare(forceFresh), phoenixBlockhashLifetime(rpc)])
          .then(([draft, lifetime]) => [draft, lifetime, startedAtMs] as const);
      };
      const usable = prepared !== undefined && prepared.revision !== null && singleAuthority &&
        readMarketMark !== undefined && isPhoenixPreparedOrderCurrent(prepared, readMarketMark());
      const preparation = usable ? Promise.resolve(null) : fresh(opening !== null);
      const signer = input.publicSigner();
      // These are read-only, but recovery can settle a stored signature and must finish under this lock.
      void preparation.catch(() => undefined);
      void signer.catch(() => undefined);
      const recovery = await reconcilePendingTradeAction({ ...rpc, owner: input.account, provider: 'phoenix' });
      if (recovery === 'pending' || recovery === 'indexing') {
        throw new Error('A previous Phoenix action is still settling.');
      }
      const [built, publicSigner] = await Promise.all([preparation, signer]);
      const reuse = usable && recovery !== 'confirmed' && isPhoenixPreparedOrderCurrent(prepared, readMarketMark());
      const transaction = reuse ? (
        hasFreshTransactionPreflight(prepared.verifiedUnsignedAtMs) ? prepared : {
          ...await refreshReviewedPhoenixBlockhash(prepared, rpc), verifiedUnsignedAtMs: null,
        }
      ) : await (async () => {
        const [{ instructions, rentAccounts }, lifetime, verifiedUnsignedAtMs] = built !== null && recovery !== 'confirmed'
          ? built : await fresh(opening !== null || recovery === 'confirmed');
        const priority = prepared?.priorityMicroLamports ??
          (order !== undefined && !order.plan.reduceOnly && reviewedFeeLamports === undefined ? 'estimate' : 0n);
        const quote = await quotePhoenixOrderTransaction(rpc, instructions, expiresAtMs, rentAccounts ?? [], priority, lifetime.blockhash);
        return { ...quote, ...lifetime, verifiedUnsignedAtMs };
      })();
      const { unsignedTransaction, feeLamports, rentLamports, instructions, blockhash, lastValidBlockHeight,
        verifiedUnsignedAtMs } = transaction;
      if (order?.plan.setupRentLamports !== undefined && rentLamports > order.plan.setupRentLamports) {
        throw new Error('Account rent changed. Review again.');
      }
      if (reviewedFeeLamports !== undefined && feeLamports > reviewedFeeLamports) {
        throw new Error('The network fee changed. Review the order again.');
      }
      if (opening?.isolated != null && opening.positionChange === null && !opening.isolated.needsRegistration) {
        await assertPhoenixOpeningAccount({ ...rpc, isolated: opening.isolated });
      }
      if (order !== undefined) logTradeTiming(order.timing, 'prepare_transaction', preparationStartedAt, 'ok');
      const signingStartedAt = performance.now();
      const result = await signAndSubmitPhoenixTransaction({
        approvalExpiresAtMs: expiresAtMs,
        operation: 'phoenix_order',
        guardedFeeLimitLamports: feeLamports,
        feePayerAddress: input.feePayer,
        idempotencyKey,
        tradingOwnerAddress: delegatedOrder ? input.account : delegate ?? input.account,
        publicSigner,
        requestSigner: input.signer,
        rpcUrl: rpc.rpcUrl,
        ...(order === undefined ? {} : { tradeTiming: order.timing, waitForConfirmation: false }),
        ...(order !== undefined && singleAuthority ? { skipBroadcastPreflight: true } : {}),
        ...(singleAuthority && verifiedUnsignedAtMs !== null ? { verifiedUnsignedAtMs } : {}),
        ...(delegatedOrder ? { delegatedOrder: true } : {}),
        localSigner: input.refundSigner,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        unsignedTransaction,
        verifyTransaction: (tx) => {
          if (Date.now() >= expiresAtMs) throw new Error('The quote expired. Review it again.');
          if (reuse && !isPhoenixPreparedOrderCurrent(prepared, readMarketMark(), expiresAtMs)) {
            throw new Error('The quote changed. Review it again.');
          }
          if (order?.plan.marketPriceLimit !== undefined) {
            const book = readPhoenixExecutionBook(input.apiOrigin, order.plan.symbol);
            if (book !== null) assertReviewedMarketDepth(order.plan, book);
          }
          if (singleAuthority && tx.recentBlockhash !== blockhash) {
            throw new Error('The order blockhash changed.');
          }
          assertReviewedInstructions(tx, input.feePayer, instructions);
        },
        onSigned: async (signature, signedTransactionBase64) => {
          if (Date.now() >= expiresAtMs) throw new Error('The quote expired. Review it again.');
          if (order !== undefined) {
            await verifyPhoenixSignedOrder({ ...input, plan: order.plan, revision: reuse ? prepared.revision : revision,
              readMarketMark: order.readMarketMark });
          }
          await checkBeforeBroadcast?.();
          if (Date.now() >= expiresAtMs || input.signal?.aborted) throw new Error('The quote expired. Review it again.');
          await writePendingTradeAction({
            amountBaseUnits: '0',
            expiresAtMs,
            idempotencyKey,
            kind: 'phoenix-order',
            owner: input.account,
            provider: 'phoenix',
            signature,
            signedTransactionBase64,
            ...(singleAuthority ? { lastValidBlockHeight } : {}),
            ...(order !== undefined && singleAuthority ? { skipBroadcastPreflight: true } : {}),
            ...(delegate === undefined ? {} : { phoenixDelegate: delegate }),
            ...(input.delegation === undefined ? {} : { phoenixDelegation: input.delegation }),
            ...(order === undefined ? {} : { orderMarket: order.plan.symbol }),
            updatedAtMs: Date.now(),
            version: 1,
          });
          if (order !== undefined) {
            logTradeTiming(order.timing, 'sign_and_checkpoint', signingStartedAt, 'ok');
            watchPhoenixOrder({
              ...rpc, signature, clientOrderId: order.plan.clientOrderId, symbol: order.plan.symbol, timing: order.timing,
              action: order.plan.positionChange?.kind === 'close' ? 'close'
                : order.plan.positionChange === null ? order.plan.action : 'update',
              side: order.plan.positionChange?.kind === 'close' ? order.plan.positionChange.previous.side : order.plan.side,
              subaccountIndex: order.plan.isolated?.subaccountIndex ?? 0,
            });
          }
        },
        onSubmissionRejected: () => removePendingTradeAction(input.account, 'phoenix'),
      });
      if (result.status === 'confirmed') {
        await removePendingTradeAction(input.account, 'phoenix');
        return result;
      }
      if (order !== undefined && result.status === 'submitted') return result;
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
