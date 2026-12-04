import { simulatePositionFillFromInputs, type NormalizedMarketParams } from '@ellipsis-labs/rise';

import type { PhoenixMarketSnapshot } from './phoenixMarketData';
import type { PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { formatDecimal, parseDecimal, PhoenixOrderValidationError, type PhoenixOrderSide } from './phoenixOrderValidation';

const SIZE_DECIMALS = 10;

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
  readonly side: PhoenixOrderSide;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly symbol: string;
}): PhoenixProjectedRisk {
  const context = input.portfolio.riskContext;
  if (context === undefined || context.market.symbol !== input.symbol) {
    throw new PhoenixOrderValidationError('Phoenix risk data is unavailable. Refresh the market.');
  }
  if (context.subaccount.markets.some(({ symbol }) => symbol !== input.symbol) ||
      Object.values(context.subaccount.spotCollateralBalances ?? {}).some((amount) => BigInt(amount) !== 0n)) {
    throw new PhoenixOrderValidationError('This account has collateral or positions outside the Perpal SOL-PERP market.');
  }
  const { baseLotsDecimals, tickSize, assetId, leverageTiers, isolatedOnly, riskFactors: factors } = context.market;
  const scaledTick = BigInt(tickSize) * 10n ** BigInt(input.snapshot.price.decimals - 6 + baseLotsDecimals);
  const bps = (exact: number | undefined, percentage: number) => BigInt(exact ?? Math.round(percentage * 100));
  const market: NormalizedMarketParams = {
    symbol: input.symbol,
    assetId,
    markPriceTicks: (input.snapshot.price.baseUnits + scaledTick / 2n) / scaledTick,
    indexPriceTicks: (input.snapshot.oraclePrice.baseUnits + scaledTick / 2n) / scaledTick,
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
  const orderTicks = (input.sizingPriceBaseUnits + (input.side === 'long' ? scaledTick - 1n : 0n)) / scaledTick;
  const projected = simulatePositionFillFromInputs({
    subaccount: context.subaccount,
    symbol: input.symbol,
    side: input.side === 'long' ? 'bid' : 'ask',
    baseLots: (input.amountBaseUnits / 10n ** BigInt(SIZE_DECIMALS - baseLotsDecimals)).toString(),
    priceTicks: orderTicks.toString(),
    feeQuoteLots: input.estimatedFeeBaseUnits.toString(),
    marginMode: 'cross',
  }, { [input.symbol]: market });
  const margin = projected.margin.margin;
  const equity = BigInt(margin.effectiveCollateralQuoteLots);
  const initial = BigInt(margin.initialMarginQuoteLots);
  const maintenance = BigInt(margin.maintenanceMarginQuoteLots);
  const available = equity - initial;
  if (equity <= 0n || available < 0n || maintenance <= 0n || equity <= maintenance) {
    throw new PhoenixOrderValidationError('Phoenix does not have enough margin for this order and its estimated fee.');
  }
  const currentInitial = parseDecimal(input.portfolio.totalMarginUsed, 6);
  const liquidationTicks = projected.liquidationPrice?.liquidationPriceTicks;
  return {
    accountHealthBps: equity * 10_000n / maintenance,
    initialMarginBaseUnits: initial > currentInitial ? initial - currentInitial : 0n,
    liquidationPrice: liquidationTicks == null ? null
      : formatDecimal(BigInt(liquidationTicks) * BigInt(tickSize), 6 - baseLotsDecimals),
    maintenanceHeadroomBaseUnits: equity - maintenance,
    projectedAvailableBaseUnits: available,
    projectedMarginUsedBaseUnits: initial,
  };
}
