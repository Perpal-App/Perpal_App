import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { parseAmount } from '@/domain/money/amount';
import { formatPositionPrice } from '@/features/trade/components/positionText';
import { usePositionProtection } from '@/features/trade/hooks/usePositionProtection';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, light, motion, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const ICON = dp(24);
const PRICE_DECIMALS = 10;
const CLOSE_HIT_SLOP = { top: 6, bottom: 6, left: 8, right: 8 } as const;

/**
 * The position's take profit and stop loss, on one line under its figures: the bullseye, then what is set
 * (`TP $67,964` in green, `SL $47,762` in red), or that nothing is, and the action that follows from it:
 * Set when nothing is set, Edit once something is. Read once from the venue and switched the moment a
 * save lands, so the card always says whether the trade is protected.
 */
export function PositionProtectionRow({ disabled, onEdit, places, position, spoken }: {
  readonly disabled: boolean;
  readonly onEdit: () => void;
  /** The market's tick places, so the triggers are shown as its prices are. */
  readonly places: number | null;
  readonly position: PhoenixPosition;
  /** The position as a screen reader names it, for the action's label. */
  readonly spoken: string;
}) {
  const reduceMotion = useReducedMotion();
  const prices = usePositionProtection(position);
  const takeProfit = prices?.takeProfit ? price(prices.takeProfit, places) : null;
  const stopLoss = prices?.stopLoss ? price(prices.stopLoss, places) : null;
  const set = takeProfit !== null || stopLoss !== null;
  const summary = prices === undefined ? 'Loading TP/SL' : !set ? 'No TP/SL'
    : [takeProfit === null ? null : `Take profit ${takeProfit}`, stopLoss === null ? null : `Stop loss ${stopLoss}`]
      .filter(Boolean).join(', ');
  return (
    <View style={styles.row}>
      <View accessibilityLabel={summary} accessible style={styles.state}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="bullseye" size={ICON} />
        </View>
        {prices === undefined ? (
          <SkeletonText metrics={typography.positionStatValue} width={dp(120)} />
        ) : (
          // The set triggers fade in where the placeholder was; nothing moves around them.
          <Animated.View {...(reduceMotion ? {} : { entering: FadeIn.duration(motion.valueFadeMs) })} style={styles.triggers}>
            {!set ? <Text style={styles.none}>No TP/SL</Text> : (
              <>
                {takeProfit === null ? null : <Trigger label="TP" tone="up" value={takeProfit} />}
                {stopLoss === null ? null : <Trigger label="SL" tone="down" value={stopLoss} />}
              </>
            )}
          </Animated.View>
        )}
      </View>
      <ChunkyButton
        accessibilityLabel={`${set ? 'Edit' : 'Set'} TP/SL for ${spoken}`}
        // Never held for the read: the editor opens at once and reads the venue behind itself.
        disabled={disabled}
        hitSlop={CLOSE_HIT_SLOP}
        label={set ? 'Edit' : 'Set TP/SL'}
        onPress={onEdit}
        size="small"
        variant="neutral"
      />
    </View>
  );
}

/** One set trigger: its two-letter tag on a green or red key, then its price. */
function Trigger({ label, tone, value }: { readonly label: string; readonly tone: 'up' | 'down'; readonly value: string }) {
  const key = tone === 'up' ? light.filterKey.green : light.filterKey.red;
  return (
    <View style={styles.trigger}>
      <View style={[styles.tag, { backgroundColor: key.fill }]}>
        <Text style={[styles.tagText, { color: key.ink }]}>{label}</Text>
      </View>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function price(value: string, places: number | null): string {
  try {
    return formatPositionPrice(parseAmount(value, PRICE_DECIMALS), places);
  } catch {
    return `$${value}`;
  }
}

const styles = StyleSheet.create({
  // Its own band at the card's foot: a hairline above, the state on the left, the action on the right.
  row: {
    minHeight: dp(44),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: neutral[6],
  },
  state: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  triggers: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: dp(2) },
  trigger: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  // The tag's key: the filter keys' green or red, ink 5.4:1.
  tag: { paddingHorizontal: dp(6), paddingVertical: 1, borderRadius: radii.pill },
  tagText: typography.positionStatLabel,
  // Inter SemiBold 15 tabular, 16.9:1 on white.
  value: { ...typography.positionStatValue, color: colors.textPrimary },
  // 14 in the secondary ink, 7.9:1.
  none: { ...typography.bodyCompact, color: colors.textSecondary },
});
