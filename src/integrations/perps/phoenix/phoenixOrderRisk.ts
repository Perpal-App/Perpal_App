import { simulatePositionFillFromInputs, type ExchangeMarketConfig, type NormalizedMarketParams } from '@ellipsis-labs/rise';

import type { PhoenixIsolatedOrder } from './phoenixIsolatedMargin';
import { isPhoenixPriceCurrent, phoenixFormatTicks, type PhoenixMarketSnapshot } from './phoenixMarketData';
import type { PhoenixPortfolioSnapshot } from './phoenixPortfolio';
import { parseDecimal, PhoenixOrderValidationError, type PhoenixOrderSide } from './phoenixOrderValidation';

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
  readonly isolated: PhoenixIsolatedOrder;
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
  const isolatedAccount = context.isolatedAccounts.find(
    (row) => row.subaccount.subaccountIndex === input.isolated.subaccountIndex,
  );
  const subaccount = isolatedAccount?.subaccount ?? {
    subaccountIndex: input.isolated.subaccountIndex, collateralBalanceQuoteLots: '0', markets: [],
  };
  if (Object.values(subaccount.spotCollateralBalances ?? {}).some((amount) => BigInt(amount) !== 0n)) {
    throw new PhoenixOrderValidationError('Spot collateral unsupported.');
  }
  const baseLots = input.amountBaseUnits / 10n ** BigInt(SIZE_DECIMALS - market.baseLotsDecimals);
  const scaledTick = parseDecimal(phoenixFormatTicks(1n, market), input.snapshot.price.decimals);
  const orderTicks = (input.sizingPriceBaseUnits + (input.side === 'long' ? scaledTick - 1n : 0n)) / scaledTick;
  const projected = simulatePositionFillFromInputs({
    subaccount,
    symbol: input.symbol,
    side: input.side === 'long' ? 'bid' : 'ask',
    baseLots: baseLots.toString(),
    priceTicks: orderTicks.toString(),
    feeQuoteLots: input.estimatedFeeBaseUnits.toString(),
    marginMode: 'isolated',
    isolatedCollateralBalanceQuoteLots: (BigInt(subaccount.collateralBalanceQuoteLots) + input.isolated.transferBaseUnits).toString(),
  }, { [input.symbol]: normalizeRiskMarket(market, input.snapshot) });
  const margin = projected.margin.margin;
  const equity = BigInt(margin.effectiveCollateralQuoteLots);
  const initial = BigInt(margin.initialMarginQuoteLots);
  const maintenance = BigInt(margin.maintenanceMarginQuoteLots);
  const available = equity - initial;
  if (equity <= 0n || available < 0n || maintenance <= 0n || equity <= maintenance) {
    throw new PhoenixOrderValidationError('Not enough margin.');
  }
  const currentInitial = isolatedAccount?.initialMarginBaseUnits ?? 0n;
  const liquidationTicks = projected.liquidationPrice?.liquidationPriceTicks;
  return {
    accountHealthBps: equity * 10_000n / maintenance,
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
