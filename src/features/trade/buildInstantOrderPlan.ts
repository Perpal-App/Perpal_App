import { parseAmount } from '@/domain/money/amount';
import type { PhoenixOrderDraft } from '@/features/trade/hooks/usePhoenixOrderFlow';
import type {
  PhoenixMarket,
  PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import { buildPhoenixOrderPlan, type PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { hasOtherPhoenixMarketExposure } from '@/integrations/perps/phoenix/phoenixOrderRisk';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { collateralShortfall } from '@/integrations/perps/tradeCollateralMath';

const PORTFOLIO_MAX_AGE_MS = 10_000;

/** Use the ticket's recent snapshot to price orders that need no remote preparation. */
export function buildInstantPhoenixOrderPlan(input: {
  readonly account: string | null;
  readonly draft: PhoenixOrderDraft;
  readonly market: PhoenixMarket;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly recoveryClear: boolean;
  readonly snapshot: PhoenixMarketSnapshot;
}): PhoenixOrderPlan | null {
  const { account, draft, market, portfolio, recoveryClear, snapshot } = input;
  if (draft.action !== 'open' || !recoveryClear || !portfolio?.initialized || account === null) return null;
  if (Date.now() - portfolio.fetchedAtMs > PORTFOLIO_MAX_AGE_MS) return null;
  if (draft.marginMode === 'cross' && hasOtherPhoenixMarketExposure(portfolio, market.venueRef)) return null;

  const collateral = parseAmount(draft.collateral, 6).baseUnits;
  let available: bigint;
  try {
    available = parseAmount(
      draft.marginMode === 'isolated' ? portfolio.availableToIsolate : portfolio.availableToSpend, 6,
    ).baseUnits;
  } catch {
    return null;
  }
  if (collateralShortfall(collateral, available) > 0n) return null;

  const plan = buildPhoenixOrderPlan({
    action: draft.action,
    collateralBaseUnits: collateral,
    leverage: Number(draft.leverage),
    marginMode: draft.marginMode,
    market,
    orderPrice: draft.limitPrice,
    orderType: draft.orderType,
    owner: account,
    portfolio,
    walletFundingAddress: account,
    side: draft.side,
    snapshot,
    ...(draft.tpSlEnabled
      ? { stopLossPrice: draft.stopLoss, takeProfitPrice: draft.takeProfit }
      : {}),
    triggerPrice: draft.triggerPrice,
  });
  return plan.isolated?.needsRegistration || plan.walletFunding !== undefined ? null : plan;
}
