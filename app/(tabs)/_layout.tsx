import { useRouter, useSegments } from 'expo-router';
import { TabList, TabSlot, TabTrigger, Tabs } from 'expo-router/ui';
import { memo, useCallback } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import type { QuickAction } from '@/navigation/tabs/QuickActions';
import { NotificationsHost } from '@/features/home/public';
import { PERPS_ARENA_ROUTE } from '@/features/perps-arena/public';
import { ActionCardHost } from '@/features/portfolio/actionCards';
import { PriceAlertsProvider } from '@/features/price-alerts/public';
import { TabBar, type TabItem } from '@/navigation/tabs/TabBar';
import { openActionCard } from '@/storage/actionCard';
import { TabBarButton } from '@/navigation/tabs/TabBarButton';
import { PageScrollProvider } from '@/navigation/tabs/pageScrollState';
import { renderTabScreen } from '@/navigation/tabs/tabScreenTransition';
import { TabEntryReady, useTabEntryWork } from '@/navigation/tabs/tabEntryWork';
import { useTabBarHeld } from '@/navigation/tabs/tabBarHold';
import { colors } from '@/theme/tokens';

/**
 * The group has no `index` route, so without this expo-router would sort the tab
 * routes alphabetically and land on `account`. Pinning it keeps the landing screen
 * aligned with the bar's first item, which also means the highlight starts under
 * the focused tab instead of springing across the pill on launch.
 */
export const unstable_settings = { initialRouteName: 'home' };

/**
 * Tab order is the bar's order and the scrub axis, so it is declared once here and
 * everything else — highlight position, haptic boundaries, index-based selection —
 * derives from it.
 */
const TABS: readonly (TabItem & { readonly href: string })[] = [
  // `/home` rather than `/`: the root path is the onboarding route, so the home tab
  // needs a segment of its own or the two would resolve to the same URL.
  { name: 'home', label: 'Home', icon: 'home', href: '/home' },
  { name: 'trade', label: 'Markets', icon: 'trade', href: '/trade' },
  { name: 'portfolio', label: 'Portfolio', icon: 'portfolio', href: '/portfolio' },
  { name: 'account', label: 'Profile', icon: 'account', href: '/account' },
];

/**
 * Authenticated shell built on expo-router's headless tabs. `TabSlot` renders the focused screen
 * full height and the solid tab bar floats over it, with the quick-action button beside it. Screens
 * keep their own safe area through `AppScreen` and add `TAB_BAR_CLEARANCE` to their bottom padding
 * so nothing hides behind the bar.
 */
export default function TabsLayout() {
  const { onLayout, ready } = useTabEntryWork();
  return (
    <TabEntryReady.Provider value={ready}>
      <TabShell onLayout={onLayout} />
    </TabEntryReady.Provider>
  );
}

const TabShell = memo(function TabShell({ onLayout }: {
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const segments = useSegments();

  // A tab root shares the bottom of the screen with the bar. A screen pushed over the
  // shell owns it outright — the market detail screen pins the order buttons down there,
  // and the bar cannot merely overlap them: the capsule samples what sits behind it, so
  // it would bury the buttons and take on their colour at the same time.
  //
  // `useSegments` reports the active route for the whole tree, not just this navigator, so
  // this catches the market and chart routes even though they are pushed on the root stack
  // rather than inside a tab — which is where they belong, and why no tab can be left
  // holding a detail screen it did not open. Read from the route rather than declared per
  // screen, so a route added later gets this without anyone remembering to opt in. Phrased
  // as "positively identified a pushed screen" rather than "not a root", so any unexpected
  // segment shape leaves the bar on screen instead of hiding it on a tab where it belongs.
  const leafSegment = segments[segments.length - 1];
  // A root-stack route outside the tab group (`/market/…`, `/history`) is pushed over the shell.
  const isPushedScreen = segments.length > 0 &&
    (segments[0] !== '(tabs)' || segments.length > 1) &&
    TABS.every((tab) => tab.name !== leafSegment);

  const router = useRouter();
  const openQuickAction = useCallback((action: QuickAction) => {
    if (action === 'perps-arena') router.push(PERPS_ARENA_ROUTE);
    else openActionCard(action);
  }, [router]);
  // A card open inside a screen (TP/SL) takes the floating bar away, so it never covers the card.
  const barHeld = useTabBarHeld();

  return (
    <PriceAlertsProvider>
      <PageScrollProvider>
        <Tabs>
          <View onLayout={onLayout} style={styles.shell}>
            {/* Sibling tabs fade through with the selected chip. */}
            <TabSlot renderFn={renderTabScreen} />
          </View>

          <TabList asChild>
            <TabBar dismissed={isPushedScreen || barHeld} onQuickAction={openQuickAction}>
              {TABS.map((tab) => (
                <TabTrigger asChild href={tab.href as never} key={tab.name} name={tab.name}>
                  <TabBarButton item={tab} />
                </TabTrigger>
              ))}
            </TabBar>
          </TabList>
        </Tabs>
        <ActionCardHost />
        <NotificationsHost />
      </PageScrollProvider>
    </PriceAlertsProvider>
  );
});

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.background },
});
