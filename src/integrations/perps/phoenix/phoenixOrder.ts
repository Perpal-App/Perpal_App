import * as Crypto from 'expo-crypto';

import {
  quotePhoenixIsolatedRent, selectPhoenixIsolatedAccount, type PhoenixIsolatedOrder,
} from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import {
  fetchPhoenixMarketSnapshots,
  isPhoenixPriceCurrent,
  phoenixFormatLots,
  phoenixFormatTicks,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  hasOtherPhoenixMarketExposure,
  projectPhoenixOpeningRisk,
  type PhoenixProjectedRisk,
} from '@/integrations/perps/phoenix/phoenixOrderRisk';
import { phoenixPortfolioFees, type PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  estimatePhoenixOrderFee,
  formatDecimal,
  isStopOrder,
  orderPrices,
  parseDecimal,
  PhoenixOrderValidationError,
  signedSide,
  validateTriggerPrice,
  type PhoenixOrderAction,
  type PhoenixOrderSide,
  type PhoenixOrderType,
} from '@/integrations/perps/phoenix/phoenixOrderValidation';
import { newTraceId } from '@/integrations/observability/clientTelemetry';
import type { PhoenixRpc } from '@/integrations/perps/phoenix/phoenixTransactions';
import { readPhoenixDepositTerms } from './phoenixDeposit';

export {
  PhoenixOrderValidationError,
  validatePhoenixOrderDraft,
} from '@/integrations/perps/phoenix/phoenixOrderValidation';
export type {
  PhoenixOrderAction,
  PhoenixOrderSide,
  PhoenixOrderType,
} from '@/integrations/perps/phoenix/phoenixOrderValidation';

const SIZE_DECIMALS = 10;
const PLAN_LIFETIME_MS = 30_000;
const SLIPPAGE_PERCENT = '0.5';

export type PhoenixMarginMode = 'isolated' | 'cross';

export type PhoenixTriggerOrder = {
  readonly clientOrderId: string;
  readonly stopPrice: string;
};

export type PhoenixOrderPlan = {
  readonly action: PhoenixOrderAction;
  readonly amount: string;
  readonly clientOrderId: string;
  readonly collateralBaseUnits: bigint;
  readonly estimatedFeeBaseUnits: bigint;
  readonly expiresAtMs: number;
  readonly isolated: PhoenixIsolatedOrder | null;
  readonly leverage: number;
  readonly marginMode: PhoenixMarginMode;
  readonly markPrice: string;
  readonly maxLeverage: number;
  readonly notionalBaseUnits: bigint;
  readonly orderPrice: string | null;
  readonly orderType: PhoenixOrderType;
  readonly reduceOnly: boolean;
  readonly positionSequenceNumber: string | null;
  readonly risk: PhoenixProjectedRisk | null;
  readonly side: PhoenixOrderSide;
  readonly signedSide: 'bid' | 'ask';
  readonly slippagePercent: string;
  readonly symbol: string;
  readonly triggerPrice: string | null;
  readonly stopLoss: PhoenixTriggerOrder | null;
  readonly takeProfit: PhoenixTriggerOrder | null;
  readonly traceId: string;
  readonly owner?: string;
  readonly networkFeeLamports?: bigint;
  readonly walletFunding?: {
    readonly owner: string;
    readonly amountBaseUnits: bigint;
    readonly walletUsdcBaseUnits: bigint;
    readonly rentLamports: bigint;
  };
};

/** The draft, market terms, and account snapshot used to price an order. */
export type PhoenixOrderPlanInput = {
  readonly action: PhoenixOrderAction;
  readonly collateralBaseUnits: bigint;
  readonly leverage: number;
  readonly marginMode: PhoenixMarginMode;
  readonly market: PhoenixMarket;
  readonly orderPrice: string | undefined;
  readonly orderType: PhoenixOrderType;
  readonly owner?: string;
  readonly portfolio: PhoenixPortfolioSnapshot;
  readonly positionSubaccountIndex?: number;
  readonly side: PhoenixOrderSide;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly stopLossPrice?: string;
  readonly takeProfitPrice?: string;
  readonly triggerPrice: string | undefined;
  readonly walletFundingAddress?: string;
};

export async function preparePhoenixOrder(input: PhoenixOrderPlanInput & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly signal?: AbortSignal | undefined;
  readonly transactionQuote?: Omit<PhoenixRpc, 'signal'> & { readonly feePayer: string; readonly usdcMint?: string };
}): Promise<PhoenixOrderPlan> {
  const otherSnapshots = input.action === 'open' && input.marginMode === 'cross' &&
    hasOtherPhoenixMarketExposure(input.portfolio, input.market.venueRef)
    ? await fetchPhoenixMarketSnapshots(input.apiOrigin)
    : undefined;
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  let plan = buildPhoenixOrderPlan({ ...input, owner: input.account, otherSnapshots });
  const quote = input.transactionQuote;
  const cancellation = input.signal === undefined ? {} : { signal: input.signal };
  const { walletFunding, isolated } = plan;
  if (walletFunding !== undefined &&
      (quote?.usdcMint === undefined || quote.feePayer !== input.account || walletFunding.owner !== input.account)) {
    throw new Error('Wallet funding is unavailable.');
  }
  if (isolated?.needsRegistration && quote === undefined) throw new Error('Phoenix account rent is unavailable.');
  const [terms, rentLamports] = await Promise.all([
    walletFunding !== undefined && quote?.usdcMint !== undefined
      ? readPhoenixDepositTerms({ ...quote, ...cancellation, owner: input.account,
          apiOrigin: input.apiOrigin, mint: quote.usdcMint, amountBaseUnits: walletFunding.amountBaseUnits })
      : undefined,
    isolated?.needsRegistration && quote !== undefined
      ? quotePhoenixIsolatedRent({ ...quote, ...cancellation, account: input.account,
          apiOrigin: input.apiOrigin, subaccountIndex: isolated.subaccountIndex })
      : undefined,
  ]);
  if (walletFunding !== undefined && terms !== undefined) {
    if (terms.tokenBalanceBaseUnits < walletFunding.amountBaseUnits) {
      throw new PhoenixOrderValidationError('Not enough wallet USDC.');
    }
    plan = { ...plan, walletFunding: { ...walletFunding,
      rentLamports: terms.rentLamports, walletUsdcBaseUnits: terms.tokenBalanceBaseUnits } };
  }
  if (isolated !== null && rentLamports !== undefined) {
    plan = { ...plan, isolated: { ...isolated, rentLamports } };
  }
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  if (!isPhoenixPriceCurrent(input.snapshot)) throw new Error('Phoenix price changed. Review the order again.');
  return plan;
}

/**
 * An order plan priced on the device, with no network: the size, notional, fee and projected risk from the
 * portfolio and mark it is given.
 *
 * Pure arithmetic over its inputs, so it is exactly as current as they are — a caller supplying cached reads
 * owns their freshness. Nothing here is trusted at signing: `submitPhoenixOrder` re-checks the plan's
 * expiry, the live price against its slippage limit, and the current market and account before signing.
 */
export function buildPhoenixOrderPlan(input: PhoenixOrderPlanInput & {
  readonly otherSnapshots?: readonly PhoenixMarketSnapshot[] | undefined;
}): PhoenixOrderPlan {
  if (!isPhoenixPriceCurrent(input.snapshot) || input.snapshot.venueRef !== input.market.venueRef) {
    throw new Error('Phoenix price is stale. Refresh before preparing the order.');
  }
  const position = input.portfolio.positions.find(
    (candidate) => candidate.symbol === input.market.venueRef && candidate.side === input.side &&
      candidate.marginMode === input.marginMode && candidate.subaccountIndex === (input.positionSubaccountIndex ?? 0),
  );
  const leverage = input.action === 'open' ? input.leverage : 1;
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > input.market.maxLeverage) {
    throw new PhoenixOrderValidationError(`Use 1× to ${input.market.maxLeverage}× leverage.`);
  }
  if (input.triggerPrice ||
      input.takeProfitPrice || input.stopLossPrice || isStopOrder(input.orderType)) {
    throw new PhoenixOrderValidationError('Use a market or limit order.');
  }
  if (input.action === 'close' && position === undefined) {
    throw new PhoenixOrderValidationError(`No open ${input.market.baseAsset} ${input.side}.`);
  }
  if (input.action === 'close' && input.orderType !== 'market') {
    throw new PhoenixOrderValidationError('Close uses a market order.');
  }
  if (input.action === 'open' && input.collateralBaseUnits <= 0n) {
    throw new PhoenixOrderValidationError('Enter an amount above 0.');
  }
  if (input.market.isolatedOnly && input.marginMode !== 'isolated') {
    throw new PhoenixOrderValidationError(`${input.market.baseAsset} is isolated only.`);
  }
  if (!input.market.tradingAvailable) throw new PhoenixOrderValidationError('Trading unavailable here.');
  const config = input.portfolio.riskContext?.markets.get(input.market.venueRef);
  if (config === undefined || phoenixFormatTicks(1n, config) !== input.market.tickSize ||
      phoenixFormatLots(1n, config.baseLotsDecimals) !== input.market.lotSize ||
      config.leverageTiers[0]?.maxLeverage !== input.market.maxLeverage) {
    throw new PhoenixOrderValidationError('Market changed. Refresh it.');
  }
  const selection = input.marginMode === 'isolated' && input.action === 'open'
    ? selectPhoenixIsolatedAccount(input.portfolio, input.market.venueRef) : null;
  const subaccountIndex = selection?.subaccountIndex ?? position?.subaccountIndex ?? 0;
  if (input.action === 'open' && input.portfolio.positions.some((row) =>
    row.symbol === input.market.venueRef && row.side !== input.side && row.subaccountIndex === subaccountIndex)) {
    throw new PhoenixOrderValidationError('Close your position first.');
  }
  const needsRegistration = selection !== null && selection.account === undefined;
  const isolated: PhoenixIsolatedOrder | null = input.marginMode === 'cross' ? null : {
    subaccountIndex,
    needsRegistration,
    transferBaseUnits: input.action === 'open' ? input.collateralBaseUnits : 0n,
    rentLamports: needsRegistration ? null : 0n,
  };
  if (input.action === 'close' && (input.takeProfitPrice || input.stopLossPrice)) {
    throw new PhoenixOrderValidationError('TP/SL is for new positions.');
  }
  if (isStopOrder(input.orderType) && (input.takeProfitPrice || input.stopLossPrice)) {
    throw new PhoenixOrderValidationError('No TP/SL on stop entries.');
  }

  const markBaseUnits = input.snapshot.price.baseUnits;
  if (markBaseUnits <= 0n) throw new Error('Phoenix mark price is invalid.');
  const prices = orderPrices({
    action: input.action,
    decimals: input.snapshot.price.decimals,
    mark: markBaseUnits,
    orderPrice: input.orderPrice,
    orderType: input.orderType,
    side: input.side,
    tickSize: input.market.tickSize,
    triggerPrice: input.triggerPrice,
  });
  const takeProfit = triggerOrder(
    input.takeProfitPrice,
    'Take-profit',
    input.side,
    'take-profit',
    markBaseUnits,
    input.market.tickSize,
    input.snapshot.price.decimals,
  );
  const stopLoss = triggerOrder(
    input.stopLossPrice,
    'Stop-loss',
    input.side,
    'stop-loss',
    markBaseUnits,
    input.market.tickSize,
    input.snapshot.price.decimals,
  );
  const grossNotional = input.action === 'open'
    ? input.collateralBaseUnits * BigInt(leverage)
    : usdNotional(position!.amount, input.snapshot.price.baseUnits);
  const fees = phoenixPortfolioFees(input.portfolio, config);
  // Reserve the fee and adverse market execution within the reviewed isolated collateral budget.
  const slippageReserve = (grossNotional * parseDecimal(SLIPPAGE_PERCENT, 2) + 9_999n) / 10_000n;
  const requestedNotionalBaseUnits = isolated === null || input.action === 'close' ? grossNotional
    : grossNotional * input.collateralBaseUnits / (input.collateralBaseUnits +
      estimatePhoenixOrderFee(grossNotional, input.orderType, fees) + (input.orderType === 'market' ? slippageReserve : 0n));
  const sizingPrice = prices.orderBaseUnits ?? prices.triggerBaseUnits ?? markBaseUnits;
  const amountBaseUnits = input.action === 'open'
    ? (requestedNotionalBaseUnits * 10n ** 14n) / sizingPrice
    : parseDecimal(position!.amount, SIZE_DECIMALS);
  const lot = parseDecimal(input.market.lotSize, SIZE_DECIMALS);
  if (lot <= 0n) throw new Error('Phoenix lot size is invalid.');
  if (input.action === 'close' && amountBaseUnits % lot !== 0n) {
    throw new PhoenixOrderValidationError(
      'Position can’t close cleanly.',
    );
  }
  const roundedAmount = amountBaseUnits - amountBaseUnits % lot;
  if (roundedAmount <= 0n) {
    throw new PhoenixOrderValidationError('Order is below the minimum.');
  }
  const notionalBaseUnits = usdNotional(
    formatDecimal(roundedAmount, SIZE_DECIMALS),
    sizingPrice,
  );
  const minimum = parseDecimal(input.market.minOrderSize, SIZE_DECIMALS);
  const maximum = parseDecimal(input.market.maxOrderSize, SIZE_DECIMALS);
  if (roundedAmount < minimum || roundedAmount > maximum) {
    throw new PhoenixOrderValidationError(
      `Size ${input.market.minOrderSize}–${input.market.maxOrderSize} ${input.market.baseAsset}.`,
    );
  }
  const estimatedFeeBaseUnits = estimatePhoenixOrderFee(notionalBaseUnits, input.orderType, fees);
  const required = input.collateralBaseUnits + (isolated === null ? estimatedFeeBaseUnits : 0n);
  const available = parseDecimal(isolated === null ? input.portfolio.availableToSpend : input.portfolio.availableToIsolate, 6);
  const shortfall = input.action === 'open' && required > available ? required - available : 0n;
  if (shortfall > 0n && input.walletFundingAddress === undefined) {
    throw new PhoenixOrderValidationError('Not enough trading balance.');
  }
  if (input.action === 'open' && (!input.market.tradingAvailable ||
      input.marginMode !== (input.market.isolatedOnly ? 'isolated' : 'cross'))) {
    throw new PhoenixOrderValidationError('Phoenix market is unavailable.');
  }
  const risk = input.action === 'open'
    ? projectPhoenixOpeningRisk({
        amountBaseUnits: roundedAmount,
        estimatedFeeBaseUnits,
        isolated,
        portfolio: input.portfolio,
        otherSnapshots: input.otherSnapshots,
        side: input.side,
        sizingPriceBaseUnits: sizingPrice,
        snapshot: input.snapshot,
        symbol: input.market.venueRef,
        walletFundingBaseUnits: shortfall,
      })
    : null;

  return {
    action: input.action,
    amount: formatDecimal(roundedAmount, SIZE_DECIMALS),
    clientOrderId: Crypto.randomUUID(),
    collateralBaseUnits: input.collateralBaseUnits,
    estimatedFeeBaseUnits,
    expiresAtMs: Date.now() + PLAN_LIFETIME_MS,
    isolated,
    leverage,
    marginMode: input.action === 'open' ? input.marginMode : position!.marginMode,
    markPrice: formatDecimal(markBaseUnits, input.snapshot.price.decimals),
    maxLeverage: input.market.maxLeverage,
    notionalBaseUnits,
    orderPrice: prices.orderPrice,
    orderType: input.orderType,
    reduceOnly: input.action === 'close',
    positionSequenceNumber: input.action === 'close' ? position!.positionSequenceNumber : null,
    risk,
    side: input.side,
    signedSide: signedSide(input.action, input.side),
    slippagePercent: SLIPPAGE_PERCENT,
    symbol: input.market.venueRef,
    triggerPrice: prices.triggerPrice,
    stopLoss,
    takeProfit,
    traceId: newTraceId(),
    ...(input.owner === undefined ? {} : { owner: input.owner }),
    ...(shortfall === 0n || input.walletFundingAddress === undefined ? {} : {
      walletFunding: { owner: input.walletFundingAddress, amountBaseUnits: shortfall, walletUsdcBaseUnits: 0n, rentLamports: 0n },
    }),
  };
}

export {
  cancelPhoenixOrder,
  PhoenixCommandPendingError,
  isPhoenixPreparedOrderCurrent,
  preparePhoenixOrderExecution,
  submitPhoenixOrder,
  type PhoenixCancellationResult,
  type PhoenixOrderSubmission,
  type PhoenixPreparedOrder,
} from '@/integrations/perps/phoenix/phoenixOrderLifecycle';

function triggerOrder(
  value: string | undefined,
  label: string,
  side: PhoenixOrderSide,
  kind: 'take-profit' | 'stop-loss',
  mark: bigint,
  tickSize: string,
  decimals: number,
): PhoenixTriggerOrder | null {
  if (value === undefined || value.trim().length === 0) return null;
  return {
    clientOrderId: Crypto.randomUUID(),
    stopPrice: validateTriggerPrice(value, label, side, kind, mark, tickSize, decimals),
  };
}

function usdNotional(amount: string, priceBaseUnits: bigint): bigint {
  return (parseDecimal(amount, SIZE_DECIMALS) * priceBaseUnits) / 10n ** 14n;
}

