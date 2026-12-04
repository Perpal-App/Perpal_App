import type { TabListProps } from 'expo-router/ui';
import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  QuickActions,
  type QuickAction,
  type QuickActionsHandle,
} from '@/navigation/tabs/QuickActions';
import {
  ACTION_LIP,
  ACTION_SIZE,
  BAR_GAP,
  BAR_HEIGHT,
  BAR_MARGIN,
  CHIP_HEIGHT,
} from '@/navigation/tabs/tabBarGeometry';
import { light } from '@/theme/tokens';

export { TAB_BAR_CLEARANCE, type TabItem } from '@/navigation/tabs/tabBarGeometry';

const DISMISS = { duration: 280, dampingRatio: 1 } as const;

/**
 * The tab shell's floating bar: a solid white pill of tabs, with the quick-action button and its
 * menu in their own layer beside it. The menu keeps its state to itself, so opening it never
 * re-renders the pill or its tabs. Hidden (slid down and faded) while a screen is pushed over the
 * shell. The bar is navigation chrome mounted beside the screens, so it reads the bottom inset itself
 * rather than through `AppScreen`.
 */
export function TabBar({
  children,
  dismissed = false,
  onQuickAction,
  ...props
}: TabListProps & {
  readonly dismissed?: boolean;
  readonly onQuickAction: (action: QuickAction) => void;
}) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, BAR_MARGIN);
  const dismissal = useSharedValue(dismissed ? 1 : 0);
  const quick = useRef<QuickActionsHandle>(null);
  const closeQuick = useCallback(() => quick.current?.close(), []);

  useEffect(() => {
    dismissal.set(withSpring(dismissed ? 1 : 0, DISMISS));
    // A screen pushed over the shell takes the bar away, and the menu with it.
    if (dismissed) closeQuick();
  }, [closeQuick, dismissal, dismissed]);

  const chromeStyle = useAnimatedStyle(() => ({
    opacity: 1 - dismissal.get(),
    transform: [{ translateY: dismissal.get() * (bottom + BAR_HEIGHT + ACTION_LIP) }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden={dismissed}
      importantForAccessibility={dismissed ? 'no-hide-descendants' : 'auto'}
      pointerEvents={dismissed ? 'none' : 'box-none'}
      style={[styles.root, chromeStyle]}
    >
      <View pointerEvents="box-none" style={[styles.row, { paddingBottom: bottom }]}>
        {/* Touching a tab while the menu is open closes it as the tab switches. */}
        <View {...props} accessibilityRole="tablist" onTouchStart={closeQuick} style={styles.pill}>
          {children}
        </View>
      </View>
      <QuickActions bottom={bottom} onAction={onQuickAction} ref={quick} right={BAR_MARGIN} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Fills the screen so the quick actions' scrim can cover it; touches pass through elsewhere.
  root: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  // Leaves room on the right for the action button, which lives in the quick-actions layer.
  row: {
    flexDirection: 'row',
    paddingLeft: BAR_MARGIN,
    paddingRight: BAR_MARGIN + ACTION_SIZE + BAR_GAP,
  },
  pill: {
    flex: 1,
    height: BAR_HEIGHT,
    // Level with the action button's face, above its lip.
    marginBottom: ACTION_LIP,
    flexDirection: 'row',
    alignItems: 'center',
    // Equal space between every tab, with the chip's inset from the pill's ends matching its inset
    // from the top and bottom.
    justifyContent: 'space-between',
    paddingHorizontal: (BAR_HEIGHT - CHIP_HEIGHT) / 2,
    borderRadius: BAR_HEIGHT / 2,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: light.tabBarBorder,
    backgroundColor: light.tabBar,
    boxShadow: [
      { offsetX: 0, offsetY: 2, blurRadius: 6, color: light.shadowNear },
      { offsetX: 0, offsetY: 10, blurRadius: 24, color: light.shadowFar },
    ],
  },
});
