import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ACTION_CARD_INNER_RADIUS, ActionCard } from '@/components/ui/ActionCard';
import { InfoDialog } from '@/components/ui/InfoDialog';
import type { DialogOrigin } from '@/components/motion/useDialogMorph';
import { friendlyNotificationMessage } from '@/storage/notificationText';
import { DetailRows, type DetailRow } from '@/features/portfolio/components/cardForm/DetailRows';
import {
  activityDateTime,
  exactActivityValue,
} from '@/features/portfolio/components/activityFormat';
import type { ActivityItem } from '@/features/portfolio/components/activityItems';
import { ACTIVITY_MARKS, ActivityStatePill } from '@/features/portfolio/components/ActivityRow';
import {
  activityAmountColor,
  activityDirection,
  activityState,
  type ActivityState,
} from '@/features/portfolio/components/activityTone';
import { colors, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';
import { FitText } from '@/components/ui/FitText';

const MARK = dp(56);
const AMOUNT_MIN_SCALE = 0.5;

/**
 * One history event in full, in the same floating card as Send and Receive: drag down or tap outside
 * to close. The row shows two decimals; this card shows the exact amount, when it happened to the
 * minute, where it stands, and every figure behind it (market, size, price, fee, wallets).
 */
export function ActivityDetailsCard({
  item,
  onClose,
}: {
  readonly item: ActivityItem | null;
  readonly onClose: () => void;
}) {
  // Kept through the exit, so the card does not blank while it leaves.
  const shown = useRetainedValue(item);
  const state = shown === null ? null : activityState(shown);
  return (
    <ActionCard
      accessibilityLabel={state?.title ?? 'Activity details'}
      onClose={onClose}
      visible={item !== null}
    >
      {shown === null || state === null ? null : <Details item={shown} state={state} />}
    </ActionCard>
  );
}

/**
 * The same event in full in a card that grows from where it was tapped and closes on its X, for a screen
 * that has no floating card of its own (the market screen's history).
 */
export function ActivityDetailsDialog({ item, onClose, origin }: {
  readonly item: ActivityItem | null;
  readonly onClose: () => void;
  readonly origin: DialogOrigin | null;
}) {
  const shown = useRetainedValue(item);
  const state = shown === null ? null : activityState(shown);
  return (
    <InfoDialog onClose={onClose} origin={origin} title={shown?.kind === 'trade' ? 'Trade details' : 'Details'} visible={item !== null}>
      {shown === null || state === null ? null : <Details item={shown} state={state} />}
    </InfoDialog>
  );
}

/**
 * A fact's value as the reader sees it: never a diagnostic. A protocol or network failure that reached a
 * fact (a URL, an HTTP status, a JSON body, a stack) reads as one short plain reason instead.
 */
function cleanFact(row: DetailRow): DetailRow {
  return row.value === null ? row : { ...row, value: friendlyNotificationMessage(row.value).replace(/\.$/u, '') };
}

function Details({
  item,
  state,
}: {
  readonly item: ActivityItem;
  readonly state: ActivityState;
}) {
  const direction = activityDirection(item);
  const rows: readonly DetailRow[] = [
    { label: 'Status', value: state.failed ? 'Failed' : state.pending ? 'Pending' : 'Confirmed' },
    { label: 'Date', value: activityDateTime(item.createdAtMs) },
    ...item.facts.map(cleanFact),
  ];

  return (
    <View style={styles.details}>
      <View style={styles.hero}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.mark, state.failed && styles.markFailed]}
        >
          <Icon3D name={ACTIVITY_MARKS[item.kind]} size={MARK} />
        </View>
        <View style={styles.titleLine}>
          <Text accessibilityRole="header" style={styles.title}>{state.title}</Text>
          <ActivityStatePill state={state} />
        </View>
        {item.value === null ? null : (
          <FitText
            minScale={AMOUNT_MIN_SCALE}
            selectable
            style={[styles.amount, { color: activityAmountColor(direction === 'error' ? 'neutral' : direction) }]}
          >
            {exactActivityValue(item.value)}
          </FitText>
        )}
      </View>
      <View style={styles.facts}>
        <DetailRows rows={rows} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  details: { gap: spacing.md },
  // Centred on the card's axis, so mark, title, and amount read as one figure, like the Send review.
  hero: { alignItems: 'center', gap: spacing.xxs, paddingTop: spacing.xs },
  mark: { width: MARK, height: MARK, marginBottom: spacing.xs },
  markFailed: { opacity: 0.45 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // 7.36:1 on the card.
  title: { ...typography.label, color: colors.textSecondary },
  // The row's round semibold face, two steps up: up 5.31:1, down 5.46:1, flat 15.87:1 on the card.
  amount: {
    ...typography.activityAmountLarge,
    alignSelf: 'stretch',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  // The review card's facts box: 16 in, a 24 corner inside the card's 32 with 8 between (concentric).
  facts: {
    padding: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
});
