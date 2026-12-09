import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ActionButton } from '@/components/ui/ActionButton';
import { FitText } from '@/components/ui/FitText';
import type { PhoenixOpenOrder } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, gradients, interfaceType, radii, spacing } from '@/theme/tokens';
import { textCap } from '@/theme/density';

/**
 * An open order, on the same raised material as the action buttons. Positions have their own card,
 * `PositionCard`, valued at live prices.
 *
 * The card is the app's `surfaceRaise` ramp with a hairline rim — a lit top edge over a deeper base,
 * which is the treatment reserved for chrome that frames data. An order is exactly that: a small
 * number of discrete objects, each one a thing you can act on. It is deliberately not used for the
 * activity feed below, where a gradient repeated down forty rows stops reading as a surface and
 * starts reading as stripes.
 *
 * Figures sit in a strip: a quiet label over a semibold tabular value, evenly spread, wrapping rather
 * than clipping at large text sizes. Six label-and-value rows said the same thing in six times the
 * height.
 */
function Card({ children }: { readonly children: ReactNode }) {
  return (
    <LinearGradient
      colors={gradients.surfaceRaise.colors}
      end={{ x: 0.5, y: 1 }}
      locations={gradients.surfaceRaise.locations}
      start={{ x: 0.5, y: 0 }}
      style={styles.card}
    >
      {children}
    </LinearGradient>
  );
}

export function OrderCard({
  onCancel,
  order,
}: {
  readonly onCancel: () => void;
  readonly order: PhoenixOpenOrder;
}) {
  const bid = order.side === 'bid';

  return (
    <Card>
      <View style={styles.header}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.symbol}>
          {order.symbol}
        </Text>
        <FitText containerStyle={styles.modeBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.mode}>Phoenix</FitText>
        <Text style={bid ? styles.long : styles.short}>{bid ? 'Buy' : 'Sell'}</Text>
      </View>

      <View style={styles.figures}>
        <Figure label="Amount" value={order.initialAmount} />
        <Figure label="Price" value={usd(order.price)} />
      </View>

      {/* The red material, because cancelling is the destructive path and the app keeps primary and
          destructive actions visibly apart. The confirmation still carries the detail. */}
      <ActionButton
        accessibilityHint={`Asks to confirm cancelling the ${order.symbol} order`}
        label="Cancel order"
        labelStyle={interfaceType.control}
        onPress={onCancel}
        tone="negative"
      />
    </Card>
  );
}

/** Printed where the venue has not published a usable value. Shared with the markets table. */
const UNAVAILABLE = '--.--';

function Figure({
  label,
  tone = 'plain',
  value,
}: {
  readonly label: string;
  readonly tone?: 'negative' | 'plain' | 'positive';
  readonly value: string;
}) {
  return (
    <View style={styles.figure}>
      <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.figureLabel}>{label}</FitText>
      <FitText
        maxFontSizeMultiplier={textCap(1.15)}
        minScale={0.8}
        selectable
        style={[
          styles.figureValue,
          tone === 'negative' && styles.negativeValue,
          tone === 'positive' && styles.positiveValue,
          value === UNAVAILABLE && styles.absent,
        ]}
      >
        {value}
      </FitText>
    </View>
  );
}

/** Groups the venue's decimal string for display. The value itself is never recomputed here. */
function usd(value: string): string {
  const [whole = '0', fraction] = value.split('.');
  const negative = whole.startsWith('-');
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  return negative ? `-$${body}` : `$${body}`;
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    gap: spacing.sm,
    padding: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    borderCurve: 'continuous',
  },
  // `space-between` as well as the mode's own `flex`, because an order card has no mode between the
  // symbol and the side: without it those two would sit together at the left edge.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  symbol: { ...interfaceType.cardTitle, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  mode: { ...interfaceType.caption, color: colors.textMuted },
  modeBox: { flex: 1, minWidth: 0, alignSelf: 'center' },
  long: { ...interfaceType.control, flexShrink: 0, color: colors.positive },
  short: { ...interfaceType.control, flexShrink: 0, color: colors.negative },
  // Each cell is only as wide as its own content and the leftover space is shared, so the row reads
  // as evenly spaced without any cell being cut off. `wrap` is the safety valve rather than the
  // layout: at normal text size the five fit one line, and if the reader scales type up they drop to
  // a second row instead of clipping.
  figures: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    rowGap: spacing.sm,
  },
  figure: { flexShrink: 1, minWidth: 0, maxWidth: '100%', gap: 1 },
  // The position cards' grid pair — a quiet label over a semibold tabular value — so an order and a
  // position read as the same kind of card.
  figureLabel: { ...interfaceType.fieldLabel, color: colors.textMuted },
  figureValue: { ...interfaceType.figureCompact, color: colors.textPrimary },
  negativeValue: { color: colors.negative },
  positiveValue: { color: colors.positive },
  absent: { color: colors.textMuted },
});
