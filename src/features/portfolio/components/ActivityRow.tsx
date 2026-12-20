import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { sharedWalletData } from '@/features/account/hooks/walletBalanceCache';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { shortActivityValue } from '@/features/portfolio/components/activityFormat';
import type { ActivityItem, ActivityKind } from '@/features/portfolio/components/activityItems';
import {
  activityAmountColor,
  activityDirection,
  activityState,
  type ActivityState,
} from '@/features/portfolio/components/activityTone';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/** The 3D mark is the icon, container-free, at the full size of its slot. */
const MARK = dp(36);
const CARD_PADDING = spacing.sm; // 12
/** The same 32 card as assets and markets (their 40 logo's 20 radius plus the 12 of padding). */
const CARD_RADIUS = dp(32);
const AMOUNT_MAX_WIDTH = '50%';
const MAX_TEXT_SCALE = 1.3;
/** A token's logo beside its ticker in a swap's title, sized to the title's cap height. */
const PAIR_LOGO = dp(18);
const ARROW = dp(14);

/** Each kind's 3D mark, the same marks the filters show. */
export const ACTIVITY_MARKS: Readonly<Record<ActivityKind, Icon3DName>> = {
  arena: 'swords',
  trade: 'trend',
  funding: 'deposit',
  withdrawal: 'withdraw',
  swap: 'swap',
  transfer: 'bag',
};

export function activityMark(item: ActivityItem): Icon3DName {
  if (item.arenaResult === 'win') return 'crown';
  if (item.arenaResult === 'loss') return 'sadFace';
  if (item.arenaResult === 'refund') return 'coinPair';
  return ACTIVITY_MARKS[item.kind];
}

/** The small Failed or Pending pill, so a state never rests on colour alone. */
export function ActivityStatePill({ state }: { readonly state: ActivityState }) {
  if (!state.failed && !state.pending) return null;
  return (
    <View style={state.failed ? styles.failed : styles.pending}>
      <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={state.failed ? styles.failedText : styles.pendingText}>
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
/**
 * A swap's title: each side's ticker with its logo from the wallet metadata the API returned (already in
 * memory from the balances, no request), `SOL → USDC`. A token whose logo is not known shows its ticker.
 */
function PairTitle({ item, title }: { readonly item: ActivityItem; readonly title: string }) {
  const pair = item.pair;
  const [from, to] = title.split(' → ');
  if (pair === undefined || from === undefined || to === undefined) {
    return <FitText containerStyle={styles.titleBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.title}>{title}</FitText>;
  }
  const metadata = sharedWalletData.metadata;
  return (
    <View style={styles.pairLine}>
      <TokenLogo size={PAIR_LOGO} url={metadata.get(pair.from)?.imageUrl ?? null} />
      <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.title}>{from}</Text>
      {/* Drawn, not typed: a text arrow sits on the baseline, low against the logos; this one is centred. */}
      <View style={styles.arrow}>
        <Svg height={ARROW} viewBox="0 0 24 24" width={ARROW}>
          <Path d="M4 12h15M14 6.5l5.5 5.5-5.5 5.5" fill="none" stroke={colors.textSecondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
        </Svg>
      </View>
      <TokenLogo size={PAIR_LOGO} url={metadata.get(pair.to)?.imageUrl ?? null} />
      <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.title}>{to}</Text>
    </View>
  );
}

export const ActivityRow = memo(function ActivityRow({
  item,
  onPress,
}: {
  readonly item: ActivityItem;
  /** Given the tap's point on screen, so what it opens can grow out of it. */
  readonly onPress?: (item: ActivityItem, origin: { readonly x: number; readonly y: number }) => void;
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
        <Icon3D name={activityMark(item)} size={MARK} />
      </View>
      <View style={styles.body}>
        <View style={styles.titleLine}>
          <PairTitle item={item} title={state.title} />
          <ActivityStatePill state={state} />
        </View>
      </View>
      {value === null ? null : (
        <FitText
          containerStyle={styles.amountBox}
          maxFontSizeMultiplier={textCap(1.15)}
          minScale={0.8}
          style={[styles.amount, { color: activityAmountColor(direction === 'error' ? 'neutral' : direction) }]}
        >
          {value}
        </FitText>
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
      onPress={(event) => onPress(item, { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY })}
      style={styles.card}
    >
      {content}
    </PressableScale>
  );
}, (before, after) => before.onPress === after.onPress && sameActivity(before.item, after.item));

/**
 * A refresh rebuilds every item object, so identity alone would redraw every row on every poll; these
 * are the fields a row draws, compared by value, so only a row that actually changed re-renders.
 */
function sameActivity(a: ActivityItem, b: ActivityItem): boolean {
  return a.facts.at(-1)?.copy === b.facts.at(-1)?.copy &&
    a.id === b.id && a.title === b.title && a.value === b.value && a.outcome === b.outcome &&
    a.kind === b.kind && a.arenaResult === b.arenaResult && a.pair?.from === b.pair?.from && a.pair?.to === b.pair?.to;
}

/** The day over a group of events: "Today", "Yesterday", or the date. */
export function ActivityDayHeader({ label }: { readonly label: string }) {
  return (
    <Text accessibilityRole="header" maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} style={styles.day}>
      {label}
    </Text>
  );
}

/**
 * The row's own shape while loading, so the card that lands is the card that was held: the 36 mark as a
 * disc, the title as one label line, the amount as one figure line at the amount's own metrics. Widths
 * vary by row, as real titles and amounts do, so the column reads as a list rather than a stripe.
 */
export function ActivityRowSkeleton({ amountWidth = 84, titleWidth = '48%' }: {
  readonly amountWidth?: number;
  readonly titleWidth?: `${number}%`;
}) {
  return (
    <View style={styles.card}>
      <Skeleton height={MARK} radius={radii.pill} width={MARK} />
      <View style={styles.body}>
        <SkeletonText metrics={typography.activityTitle} width={titleWidth} />
      </View>
      <SkeletonText align="right" metrics={typography.activityAmount} width={amountWidth} />
    </View>
  );
}

/** A day header's placeholder: the header's own line, inset and leading, about a word wide. */
export function ActivityDayHeaderSkeleton() {
  return (
    <View style={styles.daySkeleton}>
      <SkeletonText metrics={typography.fieldLabel} width={dp(56)} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: dp(64),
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
  // Logo hugs its ticker; the arrow sits a little further out on each side, all on one centre line.
  pairLine: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  arrow: { width: ARROW, height: ARROW, marginHorizontal: dp(2) },
  body: { flex: 1, minWidth: 0, gap: dp(2) },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minWidth: 0 },
  // 16.86:1 on the card.
  title: { ...typography.activityTitle, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  titleBox: { flexShrink: 1, minWidth: 0, alignSelf: 'center' },
  // The loss tint over white with the loss ink, 4.93:1.
  failed: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs - dp(2),
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: light.historyFailedFill,
  },
  failedText: { ...typography.eyebrow, letterSpacing: 0, color: colors.negative },
  pending: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs - dp(2),
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: light.historyPendingFill,
  },
  pendingText: { ...typography.eyebrow, letterSpacing: 0, color: light.historyPendingInk },
  // The brand's round face, semibold, a step up: up 5.64:1, down 5.80:1, flat 16.86:1 on the card.
  amount: { ...typography.activityAmount, textAlign: 'right', fontVariant: ['tabular-nums'] },
  // The amount keeps its width up to half the card, then shrinks to fit, never cut.
  amountBox: { flexShrink: 0, maxWidth: AMOUNT_MAX_WIDTH, alignSelf: 'center' },
  // On the page, aligned with the cards' content: 7.36:1.
  day: {
    ...typography.fieldLabel,
    paddingHorizontal: CARD_PADDING,
    paddingTop: spacing.sm,
    color: colors.textSecondary,
  },
  daySkeleton: { paddingHorizontal: CARD_PADDING, paddingTop: spacing.sm },
});
