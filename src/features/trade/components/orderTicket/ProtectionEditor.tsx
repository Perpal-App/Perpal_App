import { StyleSheet, Text, View } from 'react-native';

import { RollingText } from '@/components/motion/RollingText';
import { formatSignedBpsPercent, formatSignedDetailedUsd } from '@/domain/money/amount';
import { ProtectionPriceInput } from '@/features/trade/components/orderTicket/ProtectionPriceFields';
import { TicketChips, type ChipOption } from '@/features/trade/components/orderTicket/TicketChips';
import {
  outcomeAt,
  triggerPriceFor,
  type ProtectionBasis,
} from '@/features/trade/components/orderTicket/protectionMath';
import type { PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { colors, light, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const MINUS = '\u2212';
/** One-tap targets, as the return on the collateral: gains to take, and losses to stop at. */
const TAKE_PROFIT_TARGETS = [25, 50, 100, 200] as const;
const STOP_LOSS_TARGETS = [-10, -25, -50, -75] as const;

/**
 * Take profit and stop loss, on the order ticket and on an open position's TP/SL card, set the way leverage is: a row of one-tap targets per trigger,
 * the return they aim for on the collateral (`+50%`, `−25%`), with the chosen one under a sliding key, and
 * the exact price under them to type or fine-tune. As soon as a trigger is set, its result rolls in at the
 * right of its title, green or red: what the trade would make or lose there (`+$1.25 · +50%`), or that it
 * would be liquidated first.
 *
 * A target sets the price at the market's tick: on the ticket from the live mark and its leverage, on a
 * position from its entry and margin, offering only targets the price has not already passed. Typing a
 * price clears the key. Estimates only, before fees and slippage; the order carries the price shown.
 */
export function ProtectionEditor({ basis, editable = true, onChange, prices }: {
  readonly basis: ProtectionBasis;
  readonly editable?: boolean;
  readonly onChange: (prices: PhoenixProtectionPrices) => void;
  readonly prices: PhoenixProtectionPrices;
}) {
  return (
    <View style={styles.editor}>
      <Trigger
        basis={basis}
        editable={editable}
        kind="takeProfit"
        onChange={(value) => onChange({ ...prices, takeProfit: value })}
        value={prices.takeProfit}
      />
      <View style={styles.rule} />
      <Trigger
        basis={basis}
        editable={editable}
        kind="stopLoss"
        onChange={(value) => onChange({ ...prices, stopLoss: value })}
        value={prices.stopLoss}
      />
    </View>
  );
}

function Trigger({ basis, editable, kind, onChange, value }: {
  readonly basis: ProtectionBasis;
  readonly editable: boolean;
  readonly kind: keyof PhoenixProtectionPrices;
  readonly onChange: (value: string) => void;
  readonly value: string;
}) {
  const profit = kind === 'takeProfit';
  const label = profit ? 'Take profit' : 'Stop loss';
  const targets = (profit ? TAKE_PROFIT_TARGETS : STOP_LOSS_TARGETS)
    .map((roe) => ({ roe, price: triggerPriceFor(basis, roe) }))
    .filter((target): target is { roe: (typeof TAKE_PROFIT_TARGETS)[number] | (typeof STOP_LOSS_TARGETS)[number]; price: string } => target.price !== null);
  const options: readonly ChipOption[] = targets.map(({ roe }) => ({
    label: `${roe > 0 ? '+' : MINUS}${Math.abs(roe)}%`,
    spoken: `${label} at ${roe > 0 ? 'plus' : 'minus'} ${Math.abs(roe)} percent`,
    value: roe,
  }));
  // The key sits on a target while the price is exactly the one it set; any other price clears it.
  const selected = targets.find((target) => target.price === value)?.roe ?? null;
  const outcome = value === '' ? null : outcomeAt(basis, value);
  const result = outcome === null ? null : outcome.liquidatesFirst ? 'Liquidates first'
    : [
      outcome.pnl === null ? null : formatSignedDetailedUsd(outcome.pnl).replace('-', MINUS),
      outcome.roeBps === null ? null : formatSignedBpsPercent(outcome.roeBps).replace('-', MINUS),
    ].filter(Boolean).join(' · ');
  const gain = outcome !== null && !outcome.liquidatesFirst
    && (outcome.roeBps === null ? (outcome.pnl?.baseUnits ?? 0n) >= 0n : outcome.roeBps >= 0);
  const key = gain ? light.filterKey.green : light.filterKey.red;

  return (
    <View style={styles.trigger}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>{label}</Text>
        {result === null ? null : (
          <View
            accessibilityLabel={`Estimated ${gain ? 'profit' : 'loss'}, ${result}`}
            accessible
            style={[styles.result, { backgroundColor: key.fill }]}
          >
            <RollingText style={[styles.resultText, { color: key.ink }]} text={result} />
          </View>
        )}
      </View>
      {options.length === 0 ? null : (
        <TicketChips
          onSelect={(roe) => {
            const target = targets.find((candidate) => candidate.roe === roe);
            if (target !== undefined) onChange(target.price);
          }}
          options={options}
          selected={selected}
          surface="field"
          tone={profit ? 'positive' : 'negative'}
        />
      )}
      <View style={styles.field}>
        <ProtectionPriceInput editable={editable} label={label} onChange={onChange} value={value} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The two triggers, a hairline between them, more room around the rule than inside each.
  editor: { gap: spacing.md },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: neutral[6] },
  trigger: { gap: spacing.sm },
  titleRow: { minHeight: dp(28), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // Poppins SemiBold 16, the ticket's option names, 16.9:1 on the card.
  title: { ...typography.optionTitle, color: colors.textPrimary },
  // The result's key in the filter keys' green or red: ink 5.4:1 on its fill.
  result: { flexShrink: 1, paddingHorizontal: spacing.sm, paddingVertical: dp(3), borderRadius: radii.pill },
  resultText: typography.positionStatLabel,
  // The exact price: a white field on the grey card with a light lip, the 16 corner.
  field: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
    borderBottomWidth: 2,
    borderBottomColor: neutral[6],
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
});
