import { Text } from 'react-native';

import { amountFromBaseUnits, formatAmount, formatPerpPrice, parseAmount } from '@/domain/money/amount';
import { usdcText } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { light, typography } from '@/theme/tokens';
import { TicketFigure } from './TicketFigure';

const changeLabel = { increase: 'Increases', reduce: 'Reduces', close: 'Closes', reverse: 'Reverses' } as const;
const price = (value: string) => formatPerpPrice(parseAmount(value, 10));
const sol = (value: bigint) => `${formatAmount(amountFromBaseUnits(value, 9))} SOL`;
const detail = { ...typography.bodyCompact, color: light.textSecondary };

export function TicketOrderQuote({ asset, plan }: { readonly asset: string; readonly plan: PhoenixOrderPlan }) {
  const change = plan.positionChange;
  const rent = (plan.setupRentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  const hasProtection = plan.takeProfit !== null || plan.stopLoss !== null;
  const tradingFee = usdcText(plan.estimatedFeeBaseUnits);
  const networkFee = plan.networkFeeLamports === undefined ? null : sol(plan.networkFeeLamports);
  const cross = plan.marginMode === 'cross';
  return (
    <>
      {change === null ? null : (
        <Text accessibilityLiveRegion="polite" style={detail}>
          {`${changeLabel[change.kind]} your ${asset} ${change.previous.side}.`}
        </Text>
      )}
      {change !== null && change.kind !== 'close' ? (
        <TicketFigure label="Position after fill" value={`${change.projectedAmount} ${asset}`} wrap />
      ) : null}
      {change?.projectedEntryPrice == null ? null : (
        <TicketFigure label="Est. entry" value={price(change.projectedEntryPrice)} wrap />
      )}
      {plan.risk?.liquidationPrice == null ? null : (
        <TicketFigure
          label={cross ? 'Est. cross liq.' : 'Est. liquidation'}
          screenReaderLabel={cross ? 'Estimated liquidation with shared collateral' : 'Estimated liquidation'}
          value={price(plan.risk.liquidationPrice)}
          wrap
        />
      )}
      {plan.takeProfit === null ? null : <TicketFigure label="Take profit" value={price(plan.takeProfit.stopPrice)} wrap />}
      {plan.stopLoss === null ? null : <TicketFigure label="Stop loss" value={price(plan.stopLoss.stopPrice)} wrap />}
      {hasProtection && change !== null ? (
        <Text style={detail}>These triggers replace any existing TP/SL.</Text>
      ) : null}
      {change?.kind === 'reverse' && !hasProtection ? (
        <Text style={detail}>Set TP/SL for the new side after the fill.</Text>
      ) : null}
      <TicketFigure
        label={networkFee === null ? 'Est. trading fee' : 'Est. fees'}
        screenReaderLabel={networkFee === null ? 'Estimated trading fee' : 'Estimated trading fee plus network fee'}
        value={networkFee === null ? tradingFee : `${tradingFee} + ${networkFee}`}
        wrap
      />
      {rent === 0n ? null : <TicketFigure label="Account rent" value={sol(rent)} wrap />}
    </>
  );
}
