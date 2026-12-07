import { useEffect, useRef, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { PressableScale } from '@/components/ui/PressableScale';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import {
  countUnreadInAppNotifications,
  readVisibleNotifications,
  subscribeInAppNotifications,
} from '@/storage/inAppNotifications';
import {
  openNotificationsPanel,
  setNotificationsMarket,
  type MarketPulse,
} from '@/storage/notificationsPanel';
import { colors, layout, light, radii, typography } from '@/theme/tokens';

const BELL = 22;
/** The disc's own size; `hitSlop` keeps the touch target at 44. */
const DISC = 36;
const TRIGGER_LIP = 2;

/**
 * The bell on Home: a white disc with the 3D bell and the unread count. Pressing it measures its own
 * frame (so the panel grows out of it) and opens the panel, which the tab shell draws over everything
 * (`NotificationsHost`): no native modal to present and nothing heavy here, so it opens on the next
 * frame. It also keeps the panel's live market readings current while Home is mounted.
 */
export function NotificationsPanel({
  latestNews,
  topGainer,
  topLoser,
}: {
  readonly latestNews: MarketNewsArticle | null;
  readonly topGainer: MarketPulse | null;
  readonly topLoser: MarketPulse | null;
}) {
  const bell = useRef<View>(null);
  const activity = useSyncExternalStore(subscribeInAppNotifications, readVisibleNotifications, readVisibleNotifications);
  const unread = countUnreadInAppNotifications(activity);
  useEffect(() => {
    setNotificationsMarket({ latestNews, topGainer, topLoser });
  }, [latestNews, topGainer, topLoser]);
  const open = () => {
    const node = bell.current;
    if (node === null) {
      openNotificationsPanel(null);
      return;
    }
    node.measureInWindow((x, y, width, height) => openNotificationsPanel({ x, y, width, height }));
  };
  return (
    <View ref={bell} collapsable={false} style={styles.triggerWrapper}>
      <PressableScale
        accessibilityHint="Opens your notifications"
        accessibilityLabel={unread === 0 ? 'Notifications' : `Notifications, ${unread} unread`}
        accessibilityRole="button"
        hitSlop={(layout.minTouchTarget - DISC) / 2 + 4}
        onPress={open}
        style={styles.trigger}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
          <Icon3D name="bell" size={BELL} />
        </View>
      </PressableScale>
      {unread > 0 ? (
        <View accessibilityElementsHidden pointerEvents="none" style={styles.badge}>
          <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  triggerWrapper: { position: 'relative' },
  trigger: {
    width: DISC,
    height: DISC,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    // A small raised white key on a warm lip: white stands off the grey page (a pale tint of the same
    // lightness did not), the lip gives it the bell's warmth, and the deep amber bell reads on white.
    borderBottomWidth: TRIGGER_LIP,
    borderBottomColor: light.filterKey.gold.lip,
    backgroundColor: light.sheet,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.accent,
  },
  badgeText: { ...typography.eyebrow, fontSize: 9, color: colors.onAccent },
});
