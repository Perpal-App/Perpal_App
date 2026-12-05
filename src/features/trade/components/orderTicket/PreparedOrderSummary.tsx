import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { StyleSheet, Text, View } from 'react-native';

import { amountFromBaseUnits, formatAmountWithCommas } from '@/domain/money/amount';
import {
  accountHealthText,
  orderTypeText,
  priceText,
  usdcText,
} from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { TicketFigure } from '@/features/trade/components/orderTicket/TicketFigure';
import { TicketPanel } from '@/features/trade/components/orderTicket/TicketPanel';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { colors, interfaceType, spacing } from '@/theme/tokens';

type Row = {
  readonly label: string;
  readonly spoken?: string;
  readonly value: string;
};

/**
 * The prepared order, as the figures that will be signed.
 *
 * Every value here is read off the plan, never recomputed: this is the object the confirmation hands to
 * signing, so what the reader checks is what goes to the venue. Two panels — what the order is, and what
 * it does to the account — so the risk figures are read as a group rather than as more rows of a list.
 */
export function PreparedOrderSummary({
  baseAsset,
  plan,
}: {
  readonly baseAsset: string;
  readonly plan: PhoenixOrderPlan;
}) {
  const risk = plan.risk;

  return (
    <View style={styles.summary}>
      <Section rows={orderRows(plan, baseAsset)} title="Order" />
      {risk === null ? null : (
        <Section rows={riskRows(risk)} title={plan.isolated === null ? 'Estimated risk' : 'Estimated isolated risk'} />
      )}
    </View>
  );
}

function orderRows(plan: PhoenixOrderPlan, baseAsset: string): readonly Row[] {
  const flightCosts = plan.flight?.costs;
  const accountRent = (flightCosts?.mainRent ?? 0n) + (flightCosts?.isolatedRent ?? plan.isolated?.rentLamports ?? 0n);
  return [
    { label: 'Side', value: `${plan.action === 'open' ? 'Open' : 'Close'} ${plan.side}` },
    { label: 'Type', spoken: 'Order type', value: orderTypeText(plan.orderType) },
    { label: 'Size', value: `${plan.amount} ${baseAsset}` },
    { label: 'Notional', value: usdcText(plan.notionalBaseUnits) },
    { label: 'Mark price', value: `$${priceText(plan.markPrice)}` },
    { label: 'Sizing leverage', value: `${plan.leverage}× · ${plan.marginMode === 'cross' ? 'Cross' : 'Isolated'}` },
    ...(plan.walletFunding === undefined ? [] : [
      { label: 'From wallet', value: usdcText(plan.walletFunding.amountBaseUnits) },
      ...(plan.walletFunding.rentLamports === 0n ? [] : [{ label: 'Token account rent',
        value: `${formatAmountWithCommas(amountFromBaseUnits(plan.walletFunding.rentLamports, 9))} SOL` }]),
    ]),
    ...(plan.isolated === null || plan.isolated.transferBaseUnits === 0n ? [] : [
      { label: 'Isolated collateral', value: usdcText(plan.isolated.transferBaseUnits) },
    ]),
    ...(accountRent === 0n ? [] : [
      { label: 'Account rent', value: `${formatAmountWithCommas(amountFromBaseUnits(accountRent, 9))} SOL` },
    ]),
    { label: 'Est. fee', spoken: 'Estimated trading fee', value: usdcText(plan.estimatedFeeBaseUnits) },
    flightCosts === undefined
      ? { label: 'Max network fee', spoken: 'Maximum network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT }
      : { label: 'Network fee', value: `${formatAmountWithCommas(amountFromBaseUnits(flightCosts.fee, 9))} SOL` },
    { label: 'Max slippage', value: `${plan.slippagePercent}%` },
    ...(plan.takeProfit === null
      ? []
      : [{ label: 'Take profit', value: `$${priceText(plan.takeProfit.stopPrice)}` }]),
    ...(plan.stopLoss === null
      ? []
      : [{ label: 'Stop loss', value: `$${priceText(plan.stopLoss.stopPrice)}` }]),
  ];
}

function riskRows(risk: NonNullable<PhoenixOrderPlan['risk']>): readonly Row[] {
  return [
    { label: 'Est. added margin', value: usdcText(risk.initialMarginBaseUnits) },
    { label: 'Margin after', value: usdcText(risk.projectedMarginUsedBaseUnits) },
    { label: 'Available after', value: usdcText(risk.projectedAvailableBaseUnits) },
    {
      label: 'Maint. buffer',
      spoken: 'Maintenance margin buffer',
      value: usdcText(risk.maintenanceHeadroomBaseUnits),
    },
    { label: 'Account health', value: accountHealthText(risk.accountHealthBps) },
    {
      label: 'Projected liq.',
      spoken: 'Projected liquidation price',
      value: risk.liquidationPrice === null ? 'Unavailable' : `$${priceText(risk.liquidationPrice)}`,
    },
  ];
}

function Section({ rows, title }: { readonly rows: readonly Row[]; readonly title: string }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.eyebrow}>{title}</Text>
      <TicketPanel style={styles.panel}>
        {rows.map((row) => (
          <TicketFigure
            key={row.label}
            label={row.label}
            {...(row.spoken === undefined ? null : { screenReaderLabel: row.spoken })}
            value={row.value}
          />
        ))}
      </TicketPanel>
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { gap: spacing.md },
  section: { gap: spacing.xs },
  eyebrow: { ...interfaceType.overline, paddingHorizontal: spacing.xxs, color: colors.textMuted },
  panel: { gap: spacing.xxs, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
});
