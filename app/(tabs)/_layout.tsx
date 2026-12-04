import { useRouter, useSegments } from 'expo-router';
import { TabList, TabSlot, TabTrigger, Tabs } from 'expo-router/ui';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import type { QuickAction } from '@/navigation/tabs/QuickActions';
import { TabBar, type TabItem } from '@/navigation/tabs/TabBar';
import { TabBarButton } from '@/navigation/tabs/TabBarButton';
import { TabBarMinimizeProvider } from '@/navigation/tabs/minimizeState';
import { renderTabScreen } from '@/navigation/tabs/tabScreenTransition';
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
  const router = useRouter();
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
  const isPushedScreen =
    segments.length > 1 && TABS.every((tab) => tab.name !== leafSegment);

  // Every quick action is a funds flow, which the Portfolio tab owns. `at` makes each request new,
  // so choosing the same action twice opens it twice.
  const openQuickAction = useCallback(
    (action: QuickAction) => router.navigate({
      pathname: '/(tabs)/portfolio',
      params: { funds: action, at: String(Date.now()) },
    }),
    [router],
  );

  return (
    <TabBarMinimizeProvider>
      <Tabs>
        <View style={styles.shell}>
          {/* Tabs are siblings, not a stack, so the native push animation the rest
              of the app uses would be wrong here. `renderTabScreen` substitutes the
              shared-element morph from the onboarding handoff. */}
          <TabSlot renderFn={renderTabScreen} />
        </View>

        <TabList asChild>
          <TabBar dismissed={isPushedScreen} onQuickAction={openQuickAction}>
            {TABS.map((tab) => (
              <TabTrigger asChild href={tab.href as never} key={tab.name} name={tab.name}>
                <TabBarButton item={tab} />
              </TabTrigger>
            ))}
          </TabBar>
        </TabList>
      </Tabs>
    </TabBarMinimizeProvider>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.background },
});
