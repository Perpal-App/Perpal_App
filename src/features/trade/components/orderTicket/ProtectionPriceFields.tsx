import { StyleSheet, Text, TextInput, View } from 'react-native';

import { formatSignedBpsPercent, formatSignedDetailedUsd, parseAmount } from '@/domain/money/amount';
import { positionFigures } from '@/domain/portfolio/positionFigures';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import type { PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { colors, light, neutral, radii, spacing, typography } from '@/theme/tokens';

const MINUS = '\u2212';
/** Prices are read at the venue's ten places, as the position's own figures are. */
const PRICE_DECIMALS = 10;

const FIELDS = [
  { key: 'takeProfit', label: 'Take profit' },
  { key: 'stopLoss', label: 'Stop loss' },
] as const;

/**
 * The take-profit and stop-loss triggers for one position: a field each, the price typed after a `$`,
 * and as soon as a price is entered, what the position would make or lose if it closed there, on a key
 * in green or red at the field's right (`+$0.03 · +24.5%`). Worked out on the device from the position's
 * entry and size, the way its card values it; an estimate, before fees and slippage.
 */
export function ProtectionPriceFields({ editable = true, onChange, position, prices, surface = 'sheet' }: {
  readonly editable?: boolean;
  /**
   * What the fields sit on: `sheet`, a white card (light grey fields), or `card`, a grey option card in
   * the order ticket (white fields). Never grey on grey.
   */
  readonly surface?: 'sheet' | 'card';
  readonly onChange: (prices: PhoenixProtectionPrices) => void;
  /** Given, each field shows its estimated profit or loss at the price entered. */
  readonly position?: PhoenixPosition;
  readonly prices: PhoenixProtectionPrices;
}) {
  return (
    <View style={styles.fields}>
      {FIELDS.map(({ key, label }) => {
        const estimate = position === undefined ? null : estimateAt(position, prices[key]);
        return (
          <View key={key} style={[styles.field, surface === 'card' && styles.fieldOnCard]}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>{label}</Text>
              {estimate === null ? null : (
                <View
                  accessibilityLabel={`Estimated ${estimate.gain ? 'profit' : 'loss'} at this price, ${estimate.text}`}
                  accessible
                  style={[styles.estimate, { backgroundColor: estimate.gain ? light.filterKey.green.fill : light.filterKey.red.fill }]}
                >
                  <Text style={[styles.estimateText, { color: estimate.gain ? light.filterKey.green.ink : light.filterKey.red.ink }]}>
                    {estimate.text}
                  </Text>
                </View>
              )}
            </View>
            <View style={styles.inputRow}>
              <Text style={[styles.currency, prices[key] === '' && styles.currencyEmpty]}>$</Text>
              <TextInput
                accessibilityLabel={`${label} price`}
                editable={editable}
                inputMode="decimal"
                maxLength={24}
                onChangeText={(value) => {
                  const decimal = value.replace(',', '.');
                  if (/^\d*(?:\.\d*)?$/u.test(decimal)) onChange({ ...prices, [key]: decimal });
                }}
                placeholder="Optional"
                placeholderTextColor={colors.textMuted}
                selectionColor={light.focus}
                style={styles.input}
                value={prices[key]}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** What closing the whole position at `price` would make or lose, or `null` without a usable price. */
function estimateAt(position: PhoenixPosition, price: string): { readonly gain: boolean; readonly text: string } | null {
  if (!/^\d*\.?\d+$/u.test(price) && !/^\d+\.?$/u.test(price)) return null;
  let mark;
  try {
    mark = parseAmount(price.endsWith('.') ? price.slice(0, -1) : price, PRICE_DECIMALS);
  } catch {
    return null;
  }
  if (mark.baseUnits <= 0n) return null;
  const figures = positionFigures(position, mark, null);
  const pnl = figures?.unrealizedPnl ?? null;
  if (figures === null || pnl === null) return null;
  const bps = figures.roeBps ?? figures.pnlBps;
  const money = formatSignedDetailedUsd(pnl).replace('-', MINUS);
  return {
    gain: pnl.baseUnits >= 0n,
    text: bps === null ? money : `${money} · ${formatSignedBpsPercent(bps).replace('-', MINUS)}`,
  };
}

const styles = StyleSheet.create({
  fields: { gap: spacing.sm },
  // A light grey field on the white card (neutral 3), its own lip one step deeper, the 16 corner.
  field: {
    gap: spacing.xxs,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm - 2,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: neutral[5],
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: neutral[3],
  },
  // On the ticket's grey option card: white, with the same lip.
  fieldOnCard: { backgroundColor: light.sheet, borderBottomColor: neutral[6] },
  labelRow: { minHeight: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // 14, 7.0:1 on the field.
  label: { ...typography.bodyCompact, color: colors.textSecondary },
  // The estimate's key: the filter keys' green or red (ink 5.4:1 on its fill).
  estimate: { flexShrink: 1, paddingHorizontal: spacing.xs, paddingVertical: 2, borderRadius: radii.pill },
  estimateText: typography.positionStatLabel,
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  currency: { ...typography.priceInput, color: colors.textPrimary },
  currencyEmpty: { color: colors.textMuted },
  // Inter SemiBold 20, 15.2:1 on the field; the placeholder muted (5.3:1).
  input: { ...typography.priceInput, flex: 1, minHeight: 44, padding: 0, color: colors.textPrimary },
});
