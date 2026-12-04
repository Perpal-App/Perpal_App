import {
  buildSubaccountMarginInputsFromSnapshot,
  PhoenixHttpError,
  type ExchangeMarketConfig,
  type SubaccountMarginInputs,
  type TokenAmount,
} from '@ellipsis-labs/rise';

import { PHOENIX_LAUNCH_MARKET, phoenixClient } from './phoenixClient';
import { formatDecimal } from './phoenixOrderValidation';

export type PhoenixPosition = {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly amount: string;
  readonly entryPrice: string;
  readonly margin: string;
  readonly funding: string;
  readonly marginMode: 'isolated' | 'cross';
  readonly liquidationPrice: string | null;
  readonly unrealizedPnl: string | null;
  /** When the venue says the position was opened, in epoch milliseconds, or `null` where it does not say. */
  readonly openedAtMs: number | null;
};

export type PhoenixOpenOrder = {
  readonly orderId: string;
  readonly priceTicks: string;
  readonly subaccountIndex: number;
  readonly clientOrderId: string | null;
  readonly symbol: string;
  readonly side: 'bid' | 'ask';
  readonly price: string;
  readonly initialAmount: string;
  readonly filledAmount: string;
  readonly orderType: string;
  readonly reduceOnly: boolean;
};

export type PhoenixPortfolioSnapshot = {
  readonly initialized: boolean;
  readonly balance: string;
  readonly accountEquity: string;
  readonly crossMmr: string;
  readonly availableToSpend: string;
  readonly availableToWithdraw: string;
  readonly pendingBalance: string;
  readonly totalMarginUsed: string;
  readonly makerFee: string;
  readonly takerFee: string;
  readonly updatedAtMs: number | null;
  readonly positionsCount: number;
  readonly ordersCount: number;
  readonly stopOrdersCount: number;
  readonly riskContext?: {
    readonly market: ExchangeMarketConfig;
    readonly subaccount: SubaccountMarginInputs;
  };
  readonly positions: readonly PhoenixPosition[];
  readonly orders: readonly PhoenixOpenOrder[];
  /** Local receipt time for this complete account/positions/orders snapshot. */
  readonly fetchedAtMs: number;
};

export type PhoenixAccountSnapshot = Omit<
  PhoenixPortfolioSnapshot,
  'positions' | 'orders'
>;

export async function fetchPhoenixPortfolio(
  apiOrigin: string,
  account: string,
  signal?: AbortSignal,
  onAccount?: (snapshot: PhoenixAccountSnapshot) => void,
): Promise<PhoenixPortfolioSnapshot> {
  const client = phoenixClient(apiOrigin);
  try {
    const state = await client.api.traders().getTraderStateSnapshot(account, { traderPdaIndex: 0 });
    if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
    if (state.authority !== account || state.traderPdaIndex !== 0) {
      throw new Error('Phoenix returned a different trading account.');
    }
    const snapshot = state.snapshot;
    const main = snapshot.subaccounts.find((row) => row.subaccountIndex === 0);
    if (main === undefined && snapshot.capabilities.state === 'uninitialized') {
      const result = emptyPortfolio();
      onAccount?.(result);
      return result;
    }
    if (main === undefined || main.margin === undefined) {
      throw new Error('Phoenix is still loading the trading account.');
    }

    const market = await client.api.markets().getMarket(PHOENIX_LAUNCH_MARKET);
    if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
    const positions: PhoenixPosition[] = [];
    const orders: PhoenixOpenOrder[] = [];
    for (const row of snapshot.subaccounts) {
      for (const position of row.positions) {
        if (position.symbol !== market.symbol) continue;
        const lots = BigInt(position.basePositionLots);
        if (lots === 0n) continue;
        const risk = row.margin?.positions[position.symbol];
        if (risk === undefined) throw new Error('Phoenix position risk is unavailable.');
        positions.push({
          symbol: position.symbol,
          amount: formatDecimal(lots < 0n ? -lots : lots, market.baseLotsDecimals),
          side: lots < 0n ? 'short' : 'long',
          entryPrice: formatDecimal(BigInt(position.entryPriceTicks) * BigInt(market.tickSize), 6 - market.baseLotsDecimals),
          margin: token(risk.positionInitialMargin),
          liquidationPrice: risk.liquidationPrice.value > 0 ? token(risk.liquidationPrice) : null,
          unrealizedPnl: null,
          funding: formatDecimal(BigInt(position.unsettledFundingQuoteLots), 6),
          marginMode: row.subaccountIndex === 0 ? 'cross' : 'isolated',
          openedAtMs: null,
        });
      }
      for (const group of row.orders) {
        if (group.symbol !== market.symbol) continue;
        for (const order of group.orders) {
          if (order.change === 'closed') continue;
          orders.push({
            orderId: order.orderSequenceNumber,
            priceTicks: order.priceTicks,
            subaccountIndex: row.subaccountIndex,
            clientOrderId: null,
            symbol: group.symbol,
            side: order.side,
            price: order.priceUsd,
            initialAmount: formatDecimal(BigInt(order.initialSizeLots), market.baseLotsDecimals),
            filledAmount: formatDecimal(BigInt(order.initialSizeLots) - BigInt(order.sizeRemainingLots), market.baseLotsDecimals),
            orderType: order.orderType,
            reduceOnly: order.reduceOnly,
          });
        }
      }
    }

    // The trading balance is the cross account. Isolated balances are constrained to their own positions.
    const margin = main.margin;
    const spendable = quoteUnits(margin.effectiveCollateral) - quoteUnits(margin.initialMargin);
    const result: PhoenixPortfolioSnapshot = {
      initialized: true,
      balance: formatDecimal(BigInt(main.collateral), 6),
      accountEquity: token(margin.portfolioValue),
      crossMmr: token(margin.maintenanceMargin),
      availableToSpend: formatDecimal(spendable > 0n ? spendable : 0n, 6),
      availableToWithdraw: token(margin.withdrawableQuoteCollateral),
      pendingBalance: '0',
      totalMarginUsed: token(margin.initialMargin),
      makerFee: (market.makerFee * snapshot.makerFeeOverrideMultiplier).toFixed(8),
      takerFee: (market.takerFee * snapshot.takerFeeOverrideMultiplier).toFixed(8),
      updatedAtMs: null,
      positionsCount: snapshot.subaccounts.reduce((count, row) => count + row.positions.length, 0),
      ordersCount: snapshot.subaccounts.reduce((count, row) =>
        count + row.orders.reduce((total, group) => total + group.orders.length, 0), 0),
      riskContext: { market, subaccount: buildSubaccountMarginInputsFromSnapshot(main) },
      stopOrdersCount: snapshot.subaccounts.reduce((count, row) => count + row.triggers.length, 0),
      fetchedAtMs: Date.now(),
      positions,
      orders,
    };
    onAccount?.(result);
    return result;
  } catch (cause) {
    if (!(cause instanceof PhoenixHttpError && cause.status === 404)) throw cause;
    const snapshot = emptyPortfolio();
    onAccount?.(snapshot);
    return snapshot;
  }
}

export const fetchFreshPhoenixPortfolio = fetchPhoenixPortfolio;

export async function fetchFreshPhoenixAccount(
  apiOrigin: string,
  account: string,
  signal?: AbortSignal,
): Promise<PhoenixAccountSnapshot> {
  return fetchPhoenixPortfolio(apiOrigin, account, signal);
}

function emptyPortfolio(): PhoenixPortfolioSnapshot {
  return {
    initialized: false,
    balance: '0',
    accountEquity: '0',
    crossMmr: '0',
    availableToSpend: '0',
    availableToWithdraw: '0',
    pendingBalance: '0',
    totalMarginUsed: '0',
    makerFee: '0',
    takerFee: '0',
    updatedAtMs: null,
    positionsCount: 0,
    ordersCount: 0,
    stopOrdersCount: 0,
    fetchedAtMs: Date.now(),
    positions: [],
    orders: [],
  };
}

function quoteUnits(value: TokenAmount): bigint {
  if (value.decimals !== 6 || !Number.isSafeInteger(value.value)) {
    throw new Error('Phoenix returned invalid USDC margin data.');
  }
  return BigInt(value.value);
}

function token(value: TokenAmount): string {
  return formatDecimal(BigInt(value.value), value.decimals);
}
