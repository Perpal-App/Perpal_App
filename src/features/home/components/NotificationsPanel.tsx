import { memo, useEffect, useRef, useSyncExternalStore } from 'react';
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
import { dp, textCap } from '@/theme/density';

/** The bell itself, bare, as on the + menu's Price alerts: no disc; the slot is the bell's size. */
const BELL = dp(36);

/**
 * The bell on Home: the 3D bell on its own, no container, as the + menu draws it, with the unread count. Pressing it measures its own
 * frame (so the panel grows out of it) and opens the panel, which the tab shell draws over everything
 * (`NotificationsHost`): no native modal to present and nothing heavy here, so it opens on the next
 * frame. It also keeps the panel's live market readings current while Home is mounted.
 */
export const NotificationsPanel = memo(function NotificationsPanel({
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
        hitSlop={(layout.minTouchTarget - BELL) / 2 + 4}
        onPress={open}
        style={styles.trigger}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
          <Icon3D name="bell" size={BELL} />
        </View>
      </PressableScale>
      {unread > 0 ? (
        <View accessibilityElementsHidden pointerEvents="none" style={styles.badge}>
          <Text maxFontSizeMultiplier={textCap(1.2)} style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  triggerWrapper: { position: 'relative' },
  // The bell's own slot, centred; 44 to touch with its slop.
  trigger: { width: BELL, height: BELL, alignItems: 'center', justifyContent: 'center' },
  // The unread count: a solid red pill on the bell's upper right, ringed in the page colour so it stands
  // off the bell; the count in white Poppins Bold 11, 5.8:1 on the red.
  badge: {
    position: 'absolute',
    top: dp(-4),
    right: dp(-6),
    minWidth: dp(20),
    height: dp(20),
    paddingHorizontal: dp(5),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.negative,
  },
  badgeText: { ...typography.timelineBadge, color: light.textOnSolid, includeFontPadding: false },
});
