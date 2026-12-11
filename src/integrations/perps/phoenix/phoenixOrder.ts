import * as Crypto from 'expo-crypto';

import {
  quotePhoenixIsolatedRent, selectPhoenixIsolatedAccount, type PhoenixIsolatedOrder,
} from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import {
  isPhoenixPriceCurrent,
  phoenixFormatLots,
  phoenixFormatTicks,
  selectCurrentPhoenixSnapshot,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  projectPhoenixOpeningRisk,
  type PhoenixProjectedRisk,
} from '@/integrations/perps/phoenix/phoenixOrderRisk';
import { phoenixPortfolioFees, type PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  assertPhoenixEntryPosition, phoenixEntryMarginMode, phoenixEntryPosition, projectPhoenixPositionChange,
  type PhoenixPositionChange,
} from './phoenixPositionEntry';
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
import { fetchPhoenixExecutionBook, hasPhoenixOrderDepth, phoenixBookLevels, phoenixMarketPriceLimit,
  type PhoenixOrderBook } from './phoenixPublicMarket';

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
  readonly bookPrice?: string;
  readonly marketPriceLimit?: string;
  readonly maxLeverage: number;
  readonly notionalBaseUnits: bigint;
  readonly orderPrice: string | null;
  readonly orderType: PhoenixOrderType;
  readonly reduceOnly: boolean;
  readonly positionChange: PhoenixPositionChange | null;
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
  readonly setupRentLamports?: bigint;
  readonly stopLossLimit?: string;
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
  readonly closeReferencePrice?: string;
  readonly leverage: number;
  readonly marginMode?: PhoenixMarginMode;
  readonly market: PhoenixMarket;
  readonly orderBook?: PhoenixOrderBook;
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
  readonly readMarketMark?: () => PhoenixMarketSnapshot;
  readonly signal?: AbortSignal | undefined;
  readonly transactionQuote?: Omit<PhoenixRpc, 'signal'> & { readonly feePayer: string; readonly usdcMint?: string };
}): Promise<PhoenixOrderPlan> {
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const orderBook = input.orderType === 'market'
    ? input.orderBook ?? await fetchPhoenixExecutionBook(input.apiOrigin, input.market.venueRef, input.signal)
    : undefined;
  const currentMark = () => selectCurrentPhoenixSnapshot(input.market.venueRef, input.readMarketMark?.() ?? null, input.snapshot);
  const snapshot = currentMark();
  if (snapshot === null) throw new Error('Phoenix price changed. Review the order again.');
  let plan = buildPhoenixOrderPlan({ ...input, snapshot, owner: input.account, ...(orderBook === undefined ? {} : { orderBook }) });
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
      ? quotePhoenixIsolatedRent({ ...quote, ...cancellation })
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
  if (currentMark() === null) throw new Error('Phoenix price changed. Review the order again.');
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
export function buildPhoenixOrderPlan(input: PhoenixOrderPlanInput): PhoenixOrderPlan {
  if (!isPhoenixPriceCurrent(input.snapshot) || input.snapshot.venueRef !== input.market.venueRef) {
    throw new Error('Phoenix price is stale. Refresh before preparing the order.');
  }
  const opening = input.action === 'open';
  const position = opening ? phoenixEntryPosition(input.portfolio, input.market.venueRef)
    : input.portfolio.positions.find((candidate) => candidate.symbol === input.market.venueRef &&
        candidate.side === input.side && candidate.marginMode === input.marginMode &&
        candidate.subaccountIndex === (input.positionSubaccountIndex ?? 0));
  const marginMode = opening ? phoenixEntryMarginMode(input.market.isolatedOnly, position) : input.marginMode;
  const leverage = input.action === 'open' ? input.leverage : 1;
  if (!Number.isInteger(leverage) || leverage < 1 || leverage > input.market.maxLeverage) {
    throw new PhoenixOrderValidationError(`Use 1× to ${input.market.maxLeverage}× leverage.`);
  }
  if (input.triggerPrice || isStopOrder(input.orderType)) {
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
  if (marginMode === undefined || (position !== undefined && position.marginMode !== marginMode)) {
    throw new PhoenixOrderValidationError('Review the position on Phoenix.');
  }
  if (input.orderType !== 'market' && (input.takeProfitPrice || input.stopLossPrice)) {
    throw new PhoenixOrderValidationError('TP/SL needs a market entry.');
  }
  if (!input.market.tradingAvailable) throw new PhoenixOrderValidationError('Trading unavailable here.');
  const config = input.portfolio.riskContext?.markets.get(input.market.venueRef);
  if (config === undefined || phoenixFormatTicks(1n, config) !== input.market.tickSize ||
      phoenixFormatLots(1n, config.baseLotsDecimals) !== input.market.lotSize ||
      config.leverageTiers[0]?.maxLeverage !== input.market.maxLeverage || config.isolatedOnly !== input.market.isolatedOnly) {
    throw new PhoenixOrderValidationError('Market changed. Refresh it.');
  }
  const selection = marginMode === 'isolated' && opening && position === undefined
    ? selectPhoenixIsolatedAccount(input.portfolio) : null;
  const subaccountIndex = selection?.subaccountIndex ?? position?.subaccountIndex ?? 0;
  const needsRegistration = selection !== null && selection.account === undefined;
  let isolated: PhoenixIsolatedOrder | null = marginMode === 'cross' ? null : {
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
  const side = signedSide(input.action, input.side);
  const reference = !opening && input.closeReferencePrice !== undefined
    ? parseDecimal(input.closeReferencePrice, SIZE_DECIMALS) : markBaseUnits;
  const book = input.orderType === 'market' ? input.orderBook : undefined;
  const bookPrice = book === undefined ? undefined : phoenixBookLevels(book, side)[0]?.price.baseUnits;
  if (book !== undefined && (book.symbol !== input.market.venueRef || bookPrice === undefined)) {
    throw new PhoenixOrderValidationError('No executable Phoenix quote.');
  }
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
    : usdNotional(position!.amount, reference);
  const fees = phoenixPortfolioFees(input.portfolio, config);
  // Reserve fees and adverse execution within the entered budget, including when Max is selected.
  const slippageReserve = (grossNotional * parseDecimal(SLIPPAGE_PERCENT, 2) + 9_999n) / 10_000n;
  const requestedNotionalBaseUnits = !opening ? grossNotional
    : grossNotional * input.collateralBaseUnits / (input.collateralBaseUnits +
      estimatePhoenixOrderFee(grossNotional, input.orderType, fees) + (input.orderType === 'market' ? slippageReserve : 0n));
  const sizingPrice = prices.orderBaseUnits ?? prices.triggerBaseUnits ?? (opening ? bookPrice ?? reference : reference);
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
  let marketPriceLimit: string | undefined;
  if (book !== undefined) {
    const tick = parseDecimal(input.market.tickSize, SIZE_DECIMALS);
    if (tick <= 0n || reference <= 0n) throw new Error('Phoenix price precision is unavailable.');
    const limit = phoenixMarketPriceLimit(opening ? sizingPrice : reference, parseDecimal(SLIPPAGE_PERCENT, 2), side, tick);
    if (!hasPhoenixOrderDepth(book, side, roundedAmount, limit)) {
      throw new PhoenixOrderValidationError('Not enough liquidity within the approved price range.');
    }
    marketPriceLimit = formatDecimal(limit, SIZE_DECIMALS);
  }
  const positionChange = opening && position !== undefined
    ? projectPhoenixPositionChange(position, input.side, roundedAmount) : null;
  if (opening) assertPhoenixEntryPosition(input.portfolio, input.market.venueRef, positionChange, subaccountIndex);
  const reducing = positionChange?.kind === 'reduce' || positionChange?.kind === 'close';
  if (reducing && (takeProfit !== null || stopLoss !== null)) {
    throw new PhoenixOrderValidationError('Edit TP/SL on the position.');
  }
  if (reducing && isolated !== null) isolated = { ...isolated, transferBaseUnits: 0n };
  const estimatedFeeBaseUnits = estimatePhoenixOrderFee(notionalBaseUnits, input.orderType, fees);
  const required = reducing ? 0n : input.collateralBaseUnits;
  const available = parseDecimal(isolated === null ? input.portfolio.availableToSpend : input.portfolio.availableToIsolate, 6);
  const shortfall = input.action === 'open' && required > available ? required - available : 0n;
  if (shortfall > 0n && input.walletFundingAddress === undefined) {
    throw new PhoenixOrderValidationError('Not enough trading balance.');
  }
  const risk = opening && isolated !== null
    ? projectPhoenixOpeningRisk({
        amountBaseUnits: roundedAmount,
        estimatedFeeBaseUnits,
        isolated,
        portfolio: input.portfolio,
        reducing,
        side: input.side,
        sizingPriceBaseUnits: sizingPrice,
        snapshot: input.snapshot,
        symbol: input.market.venueRef,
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
    marginMode,
    markPrice: formatDecimal(reference, input.snapshot.price.decimals),
    ...(bookPrice === undefined ? {} : { bookPrice: formatDecimal(bookPrice, SIZE_DECIMALS) }),
    ...(marketPriceLimit === undefined ? {} : { marketPriceLimit }),
    maxLeverage: input.market.maxLeverage,
    notionalBaseUnits,
    orderPrice: prices.orderPrice,
    orderType: input.orderType,
    reduceOnly: input.action === 'close',
    positionChange,
    positionSequenceNumber: input.action === 'close' ? position!.positionSequenceNumber : null,
    risk,
    side: input.side,
    signedSide: side,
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

