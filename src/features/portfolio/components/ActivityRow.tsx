import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { shortActivityValue } from '@/features/portfolio/components/activityFormat';
import type { ActivityItem, ActivityKind } from '@/features/portfolio/components/activityItems';
import {
  activityAmountColor,
  activityDirection,
  activityState,
  type ActivityState,
} from '@/features/portfolio/components/activityTone';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/** The 3D mark is the icon, container-free, at the full size of its slot. */
const MARK = 36;
const CARD_PADDING = spacing.sm; // 12
/** The same 32 card as assets and markets (their 40 logo's 20 radius plus the 12 of padding). */
const CARD_RADIUS = 32;
const AMOUNT_MAX_WIDTH = '50%';
const MAX_TEXT_SCALE = 1.3;

/** Each kind's 3D mark, the same marks the filters show. */
export const ACTIVITY_MARKS: Readonly<Record<ActivityKind, Icon3DName>> = {
  trade: 'trend',
  funding: 'deposit',
  withdrawal: 'withdraw',
  swap: 'swap',
  transfer: 'bag',
};

/** The small Failed or Pending pill, so a state never rests on colour alone. */
export function ActivityStatePill({ state }: { readonly state: ActivityState }) {
  if (!state.failed && !state.pending) return null;
  return (
    <View style={state.failed ? styles.failed : styles.pending}>
      <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} style={state.failed ? styles.failedText : styles.pendingText}>
        {state.failed ? 'Failed' : 'Pending'}
      </Text>
    </View>
  );
}

/**
 * One event, kept short: the kind's 3D mark (no container), one plain title ("Sent", "Deposited"),
 * and the amount on the right at two decimals. The day is the group's header; a tap opens the details
 * card with the exact amount and every figure behind it.
 *
 * The amount has no sign: the title says which way it went ("Sent", "Received"), and the colour
 * repeats it, green for value arriving, red for value leaving, dark for a move that changed neither.
 */
export const ActivityRow = memo(function ActivityRow({
  item,
  onPress,
}: {
  readonly item: ActivityItem;
  readonly onPress?: (item: ActivityItem) => void;
}) {
  const direction = activityDirection(item);
  const value = item.value === null ? null : shortActivityValue(item.value);
  const state = activityState(item);
  const label = [state.title, state.failed ? 'failed' : state.pending ? 'pending' : null, value]
    .filter(Boolean)
    .join(', ');

  const content = (
    <>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.mark, state.failed && styles.markFailed]}
      >
        <Icon3D name={ACTIVITY_MARKS[item.kind]} size={MARK} />
      </View>
      <View style={styles.body}>
        <View style={styles.titleLine}>
          <Text maxFontSizeMultiplier={MAX_TEXT_SCALE} numberOfLines={1} style={styles.title}>
            {state.title}
          </Text>
          <ActivityStatePill state={state} />
        </View>
      </View>
      {value === null ? null : (
        <Text
          maxFontSizeMultiplier={MAX_TEXT_SCALE}
          numberOfLines={1}
          style={[styles.amount, { color: activityAmountColor(direction === 'error' ? 'neutral' : direction) }]}
        >
          {value}
        </Text>
      )}
    </>
  );

  if (onPress === undefined) {
    return <View accessibilityLabel={label} accessible style={styles.card}>{content}</View>;
  }
  return (
    <PressableScale
      accessibilityHint="Shows the details"
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => onPress(item)}
      style={styles.card}
    >
      {content}
    </PressableScale>
  );
});

/** The day over a group of events: "Today", "Yesterday", or the date. */
export function ActivityDayHeader({ label }: { readonly label: string }) {
  return (
    <Text accessibilityRole="header" maxFontSizeMultiplier={MAX_TEXT_SCALE} style={styles.day}>
      {label}
    </Text>
  );
}

/** The row's own shape while loading, so the card that lands is the card that was held. */
export function ActivityRowSkeleton() {
  return (
    <View style={styles.card}>
      <Skeleton height={MARK} radius={radii.pill} width={MARK} />
      <View style={styles.body}>
        <SkeletonText role="label" width="48%" />
      </View>
      <SkeletonText align="right" metrics={typography.activityAmount} width={84} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: CARD_PADDING,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // No disc: the object carries its own light, side, and contact shadow. A failed event's mark steps
  // back; the Failed pill says why, so the state never rests on the dimming alone.
  mark: { width: MARK, height: MARK, alignItems: 'center', justifyContent: 'center' },
  markFailed: { opacity: 0.45 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minWidth: 0 },
  // 16.86:1 on the card.
  title: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
  // The loss tint over white with the loss ink, 4.93:1.
  failed: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs - 2,
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: light.historyFailedFill,
  },
  failedText: { ...typography.eyebrow, letterSpacing: 0, color: colors.negative },
  pending: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs - 2,
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: light.historyPendingFill,
  },
  pendingText: { ...typography.eyebrow, letterSpacing: 0, color: light.historyPendingInk },
  // The brand's round face, semibold, a step up: up 5.64:1, down 5.80:1, flat 16.86:1 on the card.
  amount: { ...typography.activityAmount, flexShrink: 0, maxWidth: AMOUNT_MAX_WIDTH, textAlign: 'right', fontVariant: ['tabular-nums'] },
  // On the page, aligned with the cards' content: 7.36:1.
  day: {
    ...typography.fieldLabel,
    paddingHorizontal: CARD_PADDING,
    paddingTop: spacing.sm,
    color: colors.textSecondary,
  },
});
