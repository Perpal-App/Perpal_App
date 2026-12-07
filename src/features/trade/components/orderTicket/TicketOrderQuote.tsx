import { Text } from 'react-native';

import { amountFromBaseUnits, formatAmount, formatPerpPrice, parseAmount } from '@/domain/money/amount';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { light, typography } from '@/theme/tokens';
import { TicketFigure } from './TicketFigure';

const price = (value: string) => formatPerpPrice(parseAmount(value, 10));
const sol = (value: bigint) => `${formatAmount(amountFromBaseUnits(value, 9))} SOL`;
const detail = { ...typography.bodyCompact, color: light.textSecondary };

export function TicketOrderQuote({ asset, plan }: { readonly asset: string; readonly plan: PhoenixOrderPlan }) {
  const change = plan.positionChange;
  const rent = (plan.setupRentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  const hasProtection = plan.takeProfit !== null || plan.stopLoss !== null;
  const cross = plan.marginMode === 'cross';
  return (
    <>
      {change === null ? null : (
        <Text accessibilityLiveRegion="polite" style={detail}>
          {positionUpdateNote(change, plan.side, asset)}
        </Text>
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
      {rent === 0n ? null : <TicketFigure label="Account rent" value={sol(rent)} wrap />}
    </>
  );
}

function positionUpdateNote(
  change: NonNullable<PhoenixOrderPlan['positionChange']>,
  side: PhoenixOrderPlan['side'],
  asset: string,
): string {
  if (change.kind === 'close') return `Closes your ${asset} ${change.previous.side}.`;
  const size = `${change.projectedAmount}\u00a0${asset}`;
  if (change.kind === 'reverse') return `Reverses to a ${size} ${side}.`;
  const action = change.kind === 'increase' ? 'Increases' : 'Reduces';
  return `${action} your ${change.previous.side} to ${size}.`;
}
