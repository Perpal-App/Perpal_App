import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { formatAmountWithCommas, parseAmount } from '@/domain/money/amount';
import type { PhoenixOpenOrder } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const MARK = dp(36);
const CAP = textCap(1.15);
const BAR = dp(6);

/**
 * One resting order as a white card on the page, after the position cards: the market's 3D object, the
 * pair, a side key (Long in green, Short in red) and its type; the order's price at the right; then its
 * fill as a short rope with `filled / size` beside it, and a gold `Reduce only` key when it can only close.
 * The words are the facts' names alone; the figures and keys carry the rest.
 */
export const OpenOrderCard = memo(function OpenOrderCard({ order }: { readonly order: PhoenixOpenOrder }) {
  const long = order.side === 'bid';
  const tone = long ? light.filterTone.green : light.filterTone.red;
  const filled = safeNumber(order.filledAmount);
  const size = safeNumber(order.initialAmount);
  const share = size > 0 ? Math.min(Math.max(filled / size, 0), 1) : 0;
  const type = orderTypeLabel(order.orderType);
  const price = `$${decimal(order.price)}`;
  const fill = `${decimal(order.filledAmount)} / ${decimal(order.initialAmount)}`;
  return (
    <View
      accessibilityLabel={`${order.symbol}, ${long ? 'long' : 'short'} ${type} at ${price}, ${fill} filled${order.reduceOnly ? ', reduce only' : ''}`}
      accessible
      style={styles.card}
    >
      <View style={styles.top}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name={long ? 'pump' : 'dump'} size={MARK} />
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.symbol}>{order.symbol}</Text>
            <View style={[styles.key, { backgroundColor: tone.fill }]}>
              <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.keyText, { color: tone.ink }]}>{long ? 'Long' : 'Short'}</Text>
            </View>
          </View>
          <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.type}>{type}</Text>
        </View>
        <View style={styles.priceBlock}>
          <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.factLabel}>Price</Text>
          <FitText containerStyle={styles.priceBox} maxFontSizeMultiplier={CAP} minScale={0.75} style={styles.price}>{price}</FitText>
        </View>
      </View>
      <View style={styles.fillLine}>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${share * 100}%`, backgroundColor: tone.lip }]} />
        </View>
        <FitText containerStyle={styles.fillBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.fillText}>{`${fill} filled`}</FitText>
        {order.reduceOnly ? (
          <View style={[styles.key, { backgroundColor: light.filterTone.gold.fill }]}>
            <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.keyText, { color: light.filterTone.gold.ink }]}>Reduce only</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
});

/** An order still confirming: the same card's top line, its object faded and a quiet `Confirming` key. */
export function PendingOrderCard({ amount, symbol }: { readonly amount: string | undefined; readonly symbol: string }) {
  return (
    <View accessibilityLabel={`${symbol} order confirming${amount === undefined ? '' : `, ${amount}`}`} accessible style={styles.card}>
      <View style={styles.top}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.faded}>
          <Icon3D name="hourglass" size={MARK} />
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.symbol}>{symbol}</Text>
            <View style={[styles.key, { backgroundColor: light.filterTone.sky.fill }]}>
              <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.keyText, { color: light.filterTone.sky.ink }]}>Confirming</Text>
            </View>
          </View>
          {amount === undefined ? null : <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.type}>{amount}</Text>}
        </View>
      </View>
    </View>
  );
}

/** `limit`, `post_only`, `immediate_or_cancel` as their names: `Limit`, `Post only`, `Immediate or cancel`. */
function orderTypeLabel(type: string): string {
  const words = type.split('_').join(' ').trim();
  return words.length === 0 ? 'Order' : words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function decimal(value: string): string {
  try { return formatAmountWithCommas(parseAmount(value, 10)); } catch { return value; }
}

/** For the fill rope's length only: never shown, so a float's last digit cannot mislead. */
function safeNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const styles = StyleSheet.create({
  // A flat white card on the grey page, the 24 corner, as the position cards.
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  faded: { opacity: 0.6 },
  titleBlock: { flex: 1, minWidth: 0, gap: dp(2) },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // Poppins SemiBold 16 (16.9:1 on white); the type in the secondary ink (5.9:1).
  symbol: { ...typography.optionTitle, flexShrink: 1, color: colors.textPrimary },
  type: { ...typography.newsMeta, color: colors.textSecondary },
  // A pastel key in its tone, the word in its ink (green 4.9:1, red 5.9:1, gold 5.0:1, sky 5.9:1).
  key: { flexShrink: 0, paddingHorizontal: spacing.xs, paddingVertical: dp(2), borderRadius: radii.pill },
  keyText: typography.timelineBadge,
  priceBlock: { flexShrink: 1, maxWidth: '45%', alignItems: 'flex-end', gap: dp(2) },
  priceBox: { alignSelf: 'stretch' },
  factLabel: { ...typography.checkSection, color: colors.textSecondary },
  // Inter Bold 17, tabular, 16.9:1.
  price: { ...typography.assetValue, color: colors.textPrimary, textAlign: 'right' },
  fillLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // The fill: a short rounded rope, its filled share in the side's deeper tint over the page grey.
  bar: { flex: 1, height: BAR, overflow: 'hidden', borderRadius: BAR / 2, backgroundColor: colors.surfaceElevated },
  barFill: { height: '100%', borderRadius: BAR / 2 },
  fillBox: { flexShrink: 0, maxWidth: '50%', alignSelf: 'center' },
  fillText: { ...typography.tileChip, color: colors.textSecondary },
});
