import { simulatePositionFillFromInputs, type ExchangeMarketConfig, type NormalizedMarketParams } from '@ellipsis-labs/rise';

import type { PhoenixIsolatedOrder } from './phoenixIsolatedMargin';
import { fetchPhoenixMarketSnapshots, isPhoenixPriceCurrent, phoenixFormatTicks, type PhoenixMarketSnapshot } from './phoenixMarketData';
import type { PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { parseDecimal, PhoenixOrderValidationError, type PhoenixOrderSide } from './phoenixOrderValidation';

const SIZE_DECIMALS = 10;

export async function readPhoenixCrossMarks(
  apiOrigin: string, portfolio: PhoenixPortfolioSnapshot, symbol: string, signal?: AbortSignal,
) {
  const markets = portfolio.riskContext?.crossAccount.markets ?? [];
  if (!markets.some((row) => row.symbol !== symbol && hasExposure(row))) return [];
  const snapshots = await fetchPhoenixMarketSnapshots(apiOrigin);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  return snapshots;
}

function hasExposure(row: { readonly position?: { readonly basePositionLots: string } | undefined;
  readonly limitOrders?: readonly unknown[] | undefined }) {
  return BigInt(row.position?.basePositionLots ?? '0') !== 0n || Boolean(row.limitOrders?.length);
}

export type PhoenixProjectedRisk = {
  readonly accountHealthBps: bigint;
  readonly initialMarginBaseUnits: bigint;
  readonly liquidationPrice: string | null;
  readonly maintenanceHeadroomBaseUnits: bigint;
  readonly projectedAvailableBaseUnits: bigint;
  readonly projectedMarginUsedBaseUnits: bigint;
};

export function projectPhoenixOpeningRisk(input: {
  readonly amountBaseUnits: bigint;
  readonly estimatedFeeBaseUnits: bigint;
  readonly sizingPriceBaseUnits: bigint;
  readonly portfolio: PhoenixPortfolioSnapshot;
  readonly isolated: PhoenixIsolatedOrder | null;
  readonly walletTopUpBaseUnits?: bigint;
  readonly otherMarks?: readonly PhoenixMarketSnapshot[];
  readonly reducing?: boolean;
  readonly side: PhoenixOrderSide;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly symbol: string;
}): PhoenixProjectedRisk {
  const context = input.portfolio.riskContext;
  const market = context?.markets.get(input.symbol);
  if (context === undefined || market === undefined || input.snapshot.venueRef !== input.symbol ||
      !isPhoenixPriceCurrent(input.snapshot)) {
    throw new PhoenixOrderValidationError('Risk data unavailable.');
  }
  const { isolated } = input;
  const isolatedAccount = context.isolatedAccounts.find(
    (row) => row.subaccount.subaccountIndex === isolated?.subaccountIndex,
  );
  const source = isolated === null ? context.crossAccount : isolatedAccount?.subaccount ?? {
    subaccountIndex: isolated.subaccountIndex, collateralBalanceQuoteLots: '0', markets: [],
  };
  const subaccount = { ...source, markets: source.markets.filter(hasExposure) };
  if (Object.values(subaccount.spotCollateralBalances ?? {}).some((amount) => BigInt(amount) !== 0n)) {
    throw new PhoenixOrderValidationError('Spot collateral unsupported.');
  }
  const baseLots = input.amountBaseUnits / 10n ** BigInt(SIZE_DECIMALS - market.baseLotsDecimals);
  const scaledTick = parseDecimal(phoenixFormatTicks(1n, market), input.snapshot.price.decimals);
  const orderTicks = (input.sizingPriceBaseUnits + (input.side === 'long' ? scaledTick - 1n : 0n)) / scaledTick;
  const marketParams: Record<string, NormalizedMarketParams> = Object.create(null);
  marketParams[input.symbol] = normalizeRiskMarket(market, input.snapshot);
  if (isolated === null) {
    for (const row of subaccount.markets) {
      if (row.symbol === input.symbol) continue;
      const config = context.markets.get(row.symbol);
      const mark = input.otherMarks?.find((candidate) => candidate.venueRef === row.symbol);
      if (config === undefined || mark === undefined || !isPhoenixPriceCurrent(mark)) {
        throw new PhoenixOrderValidationError('Cross-margin prices unavailable.');
      }
      marketParams[row.symbol] = normalizeRiskMarket(config, mark);
    }
  }
  const collateral = BigInt(subaccount.collateralBalanceQuoteLots);
  const projected = simulatePositionFillFromInputs({
    subaccount: isolated !== null ? subaccount : {
      ...subaccount, collateralBalanceQuoteLots: (collateral + (input.walletTopUpBaseUnits ?? 0n)).toString(),
    },
    symbol: input.symbol,
    side: input.side === 'long' ? 'bid' : 'ask',
    baseLots: baseLots.toString(),
    priceTicks: orderTicks.toString(),
    feeQuoteLots: input.estimatedFeeBaseUnits.toString(),
    marginMode: isolated === null ? 'cross' : 'isolated',
    ...(isolated === null ? {} : {
      isolatedCollateralBalanceQuoteLots: (collateral + isolated.transferBaseUnits).toString(),
    }),
  }, marketParams);
  const margin = projected.margin.margin;
  const equity = BigInt(margin.effectiveCollateralQuoteLots);
  const initial = BigInt(margin.initialMarginQuoteLots);
  const maintenance = BigInt(margin.maintenanceMarginQuoteLots);
  const available = equity - initial;
  if (!input.reducing && (equity <= 0n || available < 0n || maintenance <= 0n || equity <= maintenance)) {
    throw new PhoenixOrderValidationError('Not enough margin.');
  }
  const currentInitial = isolated === null ? context.crossInitialMarginBaseUnits : isolatedAccount?.initialMarginBaseUnits ?? 0n;
  const liquidationTicks = projected.liquidationPrice?.liquidationPriceTicks;
  return {
    accountHealthBps: maintenance > 0n ? equity * 10_000n / maintenance : 0n,
    initialMarginBaseUnits: initial > currentInitial ? initial - currentInitial : 0n,
    liquidationPrice: liquidationTicks == null ? null : phoenixFormatTicks(BigInt(liquidationTicks), market),
    maintenanceHeadroomBaseUnits: equity - maintenance,
    projectedAvailableBaseUnits: available,
    projectedMarginUsedBaseUnits: initial,
  };
}

function normalizeRiskMarket(config: ExchangeMarketConfig, snapshot: PhoenixMarketSnapshot): NormalizedMarketParams {
  const { symbol, baseLotsDecimals, tickSize, assetId, leverageTiers, isolatedOnly, riskFactors: factors } = config;
  const scaledTick = parseDecimal(phoenixFormatTicks(1n, config), snapshot.price.decimals);
  const bps = (exact: number | undefined, percentage: number) => BigInt(exact ?? Math.round(percentage * 100));
  return {
    symbol,
    assetId,
    markPriceTicks: (snapshot.price.baseUnits + scaledTick / 2n) / scaledTick,
    indexPriceTicks: (snapshot.oraclePrice.baseUnits + scaledTick / 2n) / scaledTick,
    tickSize: BigInt(tickSize),
    baseLotDecimals: baseLotsDecimals,
    isolatedOnly,
    leverageTiers: leverageTiers.map((tier) => ({
      upperBoundSize: BigInt(tier.maxSizeBaseLots),
      maxLeverage: BigInt(tier.maxLeverage),
      limitOrderRiskFactorBps: bps(tier.limitOrderRiskFactorBps, tier.limitOrderRiskFactor),
    })),
    riskFactors: {
      maintenanceMarginFactorBps: bps(factors.maintenanceBps, factors.maintenance),
      backstopMarginFactorBps: bps(factors.backstopBps, factors.backstop),
      highRiskMarginFactorBps: bps(factors.highRiskBps, factors.highRisk),
    },
    cancelOrderRiskFactorBps: bps(factors.cancelOrderBps, factors.cancelOrder),
    upnlRiskFactor: bps(factors.upnlBps, factors.upnl),
    upnlRiskFactorForWithdrawals: bps(factors.upnlForWithdrawalsBps, factors.upnlForWithdrawals),
  };
}
