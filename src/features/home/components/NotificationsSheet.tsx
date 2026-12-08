import { memo, useCallback, useMemo, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import { StyleSheet, Text, View, type ListRenderItem } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { FilterChips, type FilterChip } from '@/components/ui/FilterChips';
import { PressableScale } from '@/components/ui/PressableScale';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import { NotificationRow } from '@/features/home/components/NotificationRow';
import { useMarketLogos, usePriceAlerts } from '@/features/price-alerts/public';
import { openPriceAlerts } from '@/storage/actionCard';
import {
  markAllInAppNotificationsRead,
  markInAppNotificationRead,
  type InAppNotification,
} from '@/storage/inAppNotifications';
import { closeNotificationsPanel, type MarketPulse, type NotificationsMarket } from '@/storage/notificationsPanel';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

type ReadFilter = 'all' | 'unread';
type Entry =
  | { readonly type: 'market'; readonly key: string }
  | { readonly type: 'day'; readonly key: string; readonly label: string }
  | { readonly type: 'event'; readonly key: string; readonly item: InAppNotification };

const MAX_TEXT_SCALE = 1.3;
const PULSE_ICON = dp(22);
const PULSE_LOGO = dp(20);
const CLOSE_SIZE = dp(32);
const CLOSE_GLYPH = dp(14);
const GRABBER_WIDTH = dp(40);
const GRABBER_HEIGHT = dp(5);
/** The panel's height when it has nothing to list, the swap card's resting size. */
export const EMPTY_HEIGHT = dp(280);
const DETAIL_IN = FadeIn.duration(motion.valueFadeMs);
const LIST_IN = FadeIn.duration(motion.filterChip.fadeInMs + 60);

/**
 * The panel's contents: the title row with its one bulk action, the All / Unread chips, then one
 * virtualised list (only what is on screen is drawn) of the live market block and the events by day.
 * Each line is one line; a tap opens a brief line under it. The grabber is at the foot, since the panel
 * drops from the top. Rows moving, opening and leaving glide on the card curve.
 */
export const NotificationsSheet = memo(function NotificationsSheet({
  activity,
  dragGesture,
  market,
  unread,
}: {
  readonly activity: readonly InAppNotification[];
  readonly dragGesture: ReturnType<typeof Gesture.Pan>;
  readonly market: NotificationsMarket;
  readonly unread: number;
}) {
  const reduceMotion = useReducedMotion();
  const { alerts, openTriggered } = usePriceAlerts();
  const alertLogos = useMarketLogos(activity.some((item) => item.kind === 'price-alert'));
  const triggeredAlerts = useMemo(() => new Map(alerts.filter((alert) => alert.trigger !== null)
    .map((alert) => [`price-alert:${alert.id}`, alert])), [alerts]);
  const [filter, setFilter] = useState<ReadFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const hasMarket = market.topGainer !== null || market.topLoser !== null || market.latestNews !== null;
  const entries = useMemo<readonly Entry[]>(() => {
    const scoped = filter === 'unread' ? activity.filter((item) => item.readAtMs === null) : activity;
    const list: Entry[] = filter === 'all' && hasMarket ? [{ type: 'market', key: 'market' }] : [];
    let day: string | null = null;
    for (const item of scoped) {
      const key = new Date(item.createdAtMs).toDateString();
      if (key !== day) {
        day = key;
        list.push({ type: 'day', key: `day:${key}`, label: dayLabel(item.createdAtMs) });
      }
      list.push({ type: 'event', key: item.id, item });
    }
    return list;
  }, [activity, filter, hasMarket]);
  const toggle = useCallback((item: InAppNotification) => {
    if (item.readAtMs === null) markInAppNotificationRead(item.id);
    if (item.kind === 'price-alert') {
      void openTriggered(item.id.slice('price-alert:'.length)).then((opened) => {
        if (!opened) setOpenId((current) => current === item.id ? null : item.id);
      }).catch(() => undefined);
      return;
    }
    setOpenId((current) => (current === item.id ? null : item.id));
  }, [openTriggered]);
  const chips = useMemo<readonly FilterChip<ReadFilter>[]>(() => [
    { id: 'all', label: 'All', icon: 'bell', tone: 'gold' },
    { id: 'unread', label: 'Unread', icon: 'info', tone: 'violet', count: unread === 0 ? undefined : unread },
  ], [unread]);
  const renderItem = useCallback<ListRenderItem<Entry>>(({ item: entry }) => {
    if (entry.type === 'market') return <MarketBlock market={market} />;
    if (entry.type === 'day') {
      return <Text accessibilityRole="header" maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} style={styles.day}>{entry.label}</Text>;
    }
    return (
      <NotificationRow
        alertLogos={entry.item.kind === 'price-alert' ? alertLogos : undefined}
        expanded={openId === entry.item.id}
        item={entry.item}
        onToggle={toggle}
        priceAlert={triggeredAlerts.get(entry.item.id)}
      />
    );
  }, [alertLogos, market, openId, toggle, triggeredAlerts]);
  const empty = entries.length === 0;

  return (
    <View accessibilityViewIsModal style={styles.panel}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Notifications</Text>
        {/* A flat X on a solid white disc: the same close every card in the app has. */}
        <PressableScale
          accessibilityLabel="Close notifications"
          accessibilityRole="button"
          hitSlop={8}
          onPress={closeNotificationsPanel}
          pressedScale={0.9}
          style={styles.close}
        >
          <Svg height={CLOSE_GLYPH} viewBox="0 0 24 24" width={CLOSE_GLYPH}>
            <Path d="M6 6 18 18M18 6 6 18" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeWidth={2.4} />
          </Svg>
        </PressableScale>
      </View>
      {/* The chips on the left; Read all and Manage alerts at the right of the same row, as pills
          at the chips' height, so the header keeps only the title and the close. */}
      <View style={styles.filters}>
        <View style={styles.chips}>
          <FilterChips chips={chips} inset={spacing.md} onSelect={setFilter} selected={filter} />
        </View>
        {unread > 0 ? (
          <Animated.View {...(reduceMotion ? {} : { entering: FadeIn.duration(motion.valueFadeMs), exiting: FadeOut.duration(motion.valueFadeMs) })}>
            <PressableScale
              accessibilityHint={`Marks all ${unread} unread as read`}
              accessibilityLabel="Read all"
              accessibilityRole="button"
              hitSlop={4}
              onPress={markAllInAppNotificationsRead}
              style={styles.readAll}
            >
              <Text style={styles.readAllText}>Read all</Text>
            </PressableScale>
          </Animated.View>
        ) : null}
        <PressableScale
          accessibilityLabel="Manage alerts"
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => { closeNotificationsPanel(); openPriceAlerts('manage'); }}
          style={styles.readAll}
        >
          <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.readAllText}>Manage alerts</Text>
        </PressableScale>
      </View>
      {empty ? (
        // A fixed resting size, so an emptied panel glides down to one height rather than collapsing.
        <Animated.View key={`empty:${filter}`} {...(reduceMotion ? {} : { entering: LIST_IN })} style={styles.emptyBox}>
          <EmptyResult icon="bell" style={styles.empty} title={filter === 'unread' ? 'All caught up' : 'No notifications yet'} />
        </Animated.View>
      ) : (
        // Keyed by the filter, so switching fades the new list in while the card glides to its height.
        <Animated.FlatList
          key={filter}
          {...(reduceMotion ? {} : { entering: LIST_IN })}
          bounces={false}
          contentContainerStyle={styles.list}
          data={entries}
          extraData={openId}
          initialNumToRender={12}
          {...(reduceMotion ? {} : { itemLayoutAnimation: CARD_RESIZE })}
          keyExtractor={entryKey}
          maxToRenderPerBatch={8}
          removeClippedSubviews
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          skipEnteringExitingAnimations
          style={styles.scroll}
          windowSize={5}
        />
      )}
      <GestureDetector gesture={dragGesture}>
        <View accessibilityElementsHidden style={styles.grip}>
          <View style={styles.grabber} />
        </View>
      </GestureDetector>
    </View>
  );
});

function entryKey(entry: Entry): string {
  return entry.key;
}

/**
 * The live market as one white block: the top gainer and loser with their market logos, and the
 * latest headline. Tapping the headline opens it under itself, with its source and time.
 */
const MarketBlock = memo(function MarketBlock({ market }: { readonly market: NotificationsMarket }) {
  const reduceMotion = useReducedMotion();
  const [newsOpen, setNewsOpen] = useState(false);
  const news = market.latestNews;
  return (
    <Animated.View {...(reduceMotion ? {} : { layout: CARD_RESIZE })} style={styles.pulses}>
      {market.topGainer === null ? null : <PulseRow icon="trend" label="Top gainer" pulse={market.topGainer} tone="up" />}
      {market.topLoser === null ? null : <PulseRow icon="trendDown" label="Top loser" pulse={market.topLoser} tone="down" />}
      {news === null ? null : (
        <PressableScale
          accessibilityHint={newsOpen ? 'Hides the story' : 'Shows the story'}
          accessibilityLabel={`News, ${news.headline}`}
          accessibilityRole="button"
          accessibilityState={{ expanded: newsOpen }}
          onPress={() => setNewsOpen((open) => !open)}
          pressedScale={0.98}
          style={styles.news}
        >
          <View style={styles.pulse}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon3D name="news" size={PULSE_ICON} />
            </View>
            <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.pulseLabel}>News</Text>
            <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.newsTitle}>{news.headline}</Text>
          </View>
          {newsOpen ? (
            <Animated.View {...(reduceMotion ? {} : { entering: DETAIL_IN })} style={styles.story}>
              <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={4} style={styles.storyText}>
                {news.summary ?? news.headline}
              </Text>
              <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.storySource}>
                {`${news.source} · ${TIME.format(new Date(news.publishedAtMs))}`}
              </Text>
            </Animated.View>
          ) : null}
        </PressableScale>
      )}
    </Animated.View>
  );
});

function PulseRow({ icon, label, pulse, tone }: {
  readonly icon: Icon3DName;
  readonly label: string;
  readonly pulse: MarketPulse;
  readonly tone: 'up' | 'down';
}) {
  const [symbol] = pulse.text.split(' ');
  return (
    <View accessibilityLabel={`${label}, ${pulse.text}`} accessible style={styles.pulse}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={icon} size={PULSE_ICON} />
      </View>
      <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={styles.pulseLabel}>{label}</Text>
      <View style={styles.pulseValue}>
        {pulse.iconUrl === null ? null : <MarketLogo size={PULSE_LOGO} symbol={symbol ?? ''} url={pulse.iconUrl} />}
        <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={[styles.pulseText, tone === 'up' ? styles.up : styles.down]}>
          {pulse.text}
        </Text>
      </View>
    </View>
  );
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** "Today", "Yesterday", or the date, by calendar day. */
function dayLabel(timeMs: number): string {
  const day = new Date(timeMs).toDateString();
  const now = new Date();
  if (day === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day === yesterday.toDateString()) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: now.getFullYear() === new Date(timeMs).getFullYear() ? undefined : 'numeric',
  }).format(new Date(timeMs));
}

const styles = StyleSheet.create({
  // The panel's contents; its grey card and its frame belong to the host.
  panel: { flexShrink: 1, paddingTop: spacing.md, gap: spacing.sm },
  header: {
    minHeight: dp(36),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  // Poppins Bold 20, 15.9:1 on the grey card. It takes the room, so the X sits at the right.
  title: { ...typography.navTitle, flex: 1, minWidth: 0, color: colors.textPrimary },
  close: {
    width: CLOSE_SIZE,
    height: CLOSE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: CLOSE_SIZE / 2,
    backgroundColor: light.sheet,
  },
  // The chips' row: they scroll in the room left of Read all, which ends on the header's 16 edge.
  filters: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingRight: spacing.md },
  chips: { flex: 1, minWidth: 0 },
  // A solid white pill on the grey card at the chips' 36 height, the label in violet ink (6.6:1).
  readAll: {
    minHeight: dp(36),
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  readAllText: { ...typography.notificationTitle, color: light.link },
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { gap: spacing.xs, paddingTop: spacing.xxs, paddingHorizontal: spacing.sm, paddingBottom: spacing.xs },
  emptyBox: { height: EMPTY_HEIGHT - dp(112), justifyContent: 'center' },
  empty: { flexGrow: 0, paddingTop: 0, paddingBottom: 0 },
  // The live market as one solid white block of one-line pulses.
  pulses: { gap: dp(2), padding: spacing.xxs, marginBottom: spacing.xs, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  pulse: { minHeight: dp(40), flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm },
  // 5.9:1 on white.
  pulseLabel: { ...typography.notificationDetail, flexShrink: 0, color: colors.textSecondary },
  pulseValue: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xxs + dp(2) },
  pulseText: { ...typography.notificationFigure, flexShrink: 1 },
  up: { color: colors.positive },
  down: { color: colors.negative },
  news: { borderRadius: radii.md },
  newsTitle: { ...typography.notificationTitle, flex: 1, minWidth: 0, textAlign: 'right', color: colors.textPrimary },
  story: { gap: dp(2), paddingHorizontal: spacing.sm, paddingBottom: spacing.xs },
  storyText: { ...typography.notificationTitle, color: colors.textPrimary },
  storySource: { ...typography.notificationDetail, color: colors.textSecondary },
  // 5.6:1 on the grey card.
  day: { ...typography.notificationDetail, paddingTop: spacing.xs, paddingHorizontal: spacing.xs, color: colors.textSecondary },
  grip: { height: dp(24), alignItems: 'center', justifyContent: 'center' },
  grabber: { width: GRABBER_WIDTH, height: GRABBER_HEIGHT, borderRadius: GRABBER_HEIGHT / 2, backgroundColor: colors.borderStrong },
});
