import {
  buildLimitOrderPacketFromMarketParams, buildMarketOrderPacketFromMarketParams, OrderFlags, Side, symbol, type Authority,
} from '@ellipsis-labs/rise';
import { PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import {
  signAndSubmitMultiAuthorityLegacyTransaction,
  type PublicMultiAuthorityLegacySigner,
} from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

import { phoenixClient } from './phoenixClient';
import { buildPhoenixIsolatedSetup, selectPhoenixIsolatedAccount } from './phoenixIsolatedMargin';
import {
  fetchPhoenixMarketSnapshots, fetchPhoenixPrice, isPhoenixPriceCurrent, phoenixFormatTicks, phoenixMarketAcceptsOrders,
} from './phoenixMarketData';
import type { PhoenixOrderPlan } from './phoenixOrder';
import type { PhoenixOrderStatus } from './phoenixOrderReconciliation';
import { hasOtherPhoenixMarketExposure, projectPhoenixOpeningRisk } from './phoenixOrderRisk';
import { estimatePhoenixOrderFee, formatDecimal, parseDecimal } from './phoenixOrderValidation';
import { fetchFreshPhoenixPortfolio, phoenixPortfolioFees } from './phoenixPortfolio';
import {
  assertReviewedInstructions, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhash, phoenixInstruction, quotePhoenixTransaction,
  unsignedBytes, verifiedPhoenixClient, verifyPhoenixInstructions, withPhoenixAction, type PhoenixRpc,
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

export async function submitPhoenixOrder(input: OrderInput & {
  readonly intentStartedAtMs: number;
  readonly plan: PhoenixOrderPlan;
}): Promise<PhoenixOrderSubmission> {
  const { plan } = input;
  const isolated = plan.isolated;
  if (plan.triggerPrice !== null ||
      plan.stopLoss !== null || plan.takeProfit !== null || (isolated === null) !== (plan.marginMode === 'cross') ||
      (plan.orderType !== 'market' && plan.orderType !== 'limit')) {
    throw new Error('This Phoenix order type is unavailable.');
  }
  if (Date.now() >= plan.expiresAtMs) throw new Error('The order quote expired. Review it again.');

  const [{ client }, fresh, portfolio, market] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin),
    fetchPhoenixPrice(input.apiOrigin, plan.symbol, input.signal),
    fetchFreshPhoenixPortfolio(input.apiOrigin, input.account, input.signal),
    phoenixClient(input.apiOrigin).api.markets().getMarket(plan.symbol),
  ]);
  const tier = market.leverageTiers[0];
  const reviewedMarket = portfolio.riskContext?.markets.get(plan.symbol);
  if (!portfolio.initialized || market.symbol !== plan.symbol || !phoenixMarketAcceptsOrders(market) ||
      !isPhoenixPriceCurrent(fresh) || (market.isolatedOnly && isolated === null) || tier?.maxLeverage !== plan.maxLeverage ||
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
        isolated.transferBaseUnits > parseDecimal(portfolio.availableToIsolate, 6) ||
        portfolio.positions.some((row) => row.symbol === plan.symbol &&
          row.subaccountIndex === isolated.subaccountIndex && row.side !== plan.side)) {
      throw new Error('The Phoenix isolated balance or account changed. Review the order again.');
    }
  } else {
    const available = parseDecimal(portfolio.availableToSpend, 6);
    if (available < plan.collateralBaseUnits + fee) {
      throw new Error('The available balance changed. Review the order again.');
    }
  }

  const side = plan.signedSide === 'bid' ? Side.Bid : Side.Ask;
  const mark = parseDecimal(plan.markPrice, PRICE_DECIMALS);
  const slippage = parseDecimal(plan.slippagePercent, 2);
  const bound = mark * (side === Side.Bid ? 10_000n + slippage : 10_000n - slippage) / 10_000n;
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
  const signature = await submit(input, instructions, plan.clientOrderId, plan.traceId, plan.expiresAtMs, reviewedRent);
  // A confirmation lands the IOC instruction. The venue history remains authoritative about fills.
  return { orderId: signature, orderStatus: 'accepted', traceId: plan.traceId };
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
    await submit(input, [phoenixInstruction(ix)], traceId, traceId, Date.now() + 30_000);
  } catch (cause) {
    if (cause instanceof PhoenixCommandPendingError) return { orderStatus: null, status: 'pending', traceId };
    throw cause;
  }
  return { orderStatus: 'cancelled', status: 'cancelled', traceId };
}

async function submit(
  input: OrderInput,
  instructions: readonly TransactionInstruction[],
  idempotencyKey: string,
  traceId: string,
  expiresAtMs: number,
  reviewedRent?: { readonly address: string; readonly maxLamports: bigint },
): Promise<string> {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  return withPhoenixAction(input.account, async () => {
    try {
      const rpc = { ...input, rpcUrl: config.value.api.rpcUrl };
      const recovery = await reconcilePendingTradeAction({
        ...rpc, owner: input.account, provider: 'phoenix',
      });
      if (recovery === 'pending' || recovery === 'indexing') {
        throw new PhoenixCommandPendingError('A previous Phoenix action is still settling.', traceId);
      }

      verifyPhoenixInstructions(instructions, [input.account, input.feePayer]);
      const transaction = new Transaction({
        feePayer: new PublicKey(input.feePayer), recentBlockhash: await phoenixBlockhash(rpc),
      }).add(...instructions);
      const { feeLamports, accountLamports } = await quotePhoenixTransaction(
        transaction, rpc, reviewedRent === undefined ? [] : [reviewedRent.address],
      );
      if (reviewedRent !== undefined && (accountLamports[0] == null || accountLamports[0] > reviewedRent.maxLamports)) {
        throw new Error('The Phoenix account rent changed. Review the order again.');
      }
      if (feeLamports > PHOENIX_NETWORK_FEE_CAP_LAMPORTS || Date.now() >= expiresAtMs) {
        throw new Error('The Solana fee or quote changed. Review the order again.');
      }

      const result = await signAndSubmitMultiAuthorityLegacyTransaction({
        operation: 'phoenix_order',
        feePayerAddress: input.feePayer,
        idempotencyKey,
        tradingOwnerAddress: input.account,
        publicSigner: await input.publicSigner(),
        requestSigner: input.signer,
        rpcUrl: rpc.rpcUrl,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        unsignedTransaction: unsignedBytes(transaction),
        verifyTransaction: (tx) => assertReviewedInstructions(tx, input.feePayer, instructions),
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
      if (pending?.kind === 'phoenix-order') {
        throw new PhoenixCommandPendingError('The Phoenix transaction is still being checked.', traceId);
      }
      throw cause;
    }
  });
}

export async function recoverPhoenixSubmission(input: PhoenixRpc & {
  readonly account: string;
}): Promise<string | null> {
  const pending = await readPendingTradeAction(input.account, 'phoenix');
  if (pending?.kind !== 'phoenix-order' && pending?.kind !== 'phoenix-registration') return null;
  const status = await reconcilePendingTradeAction({ ...input, owner: input.account, provider: 'phoenix' });
  return status === 'confirmed' && pending.kind === 'phoenix-order' ? pending.signature : null;
}
