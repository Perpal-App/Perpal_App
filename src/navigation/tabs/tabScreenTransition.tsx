import type { TabsDescriptor, TabsSlotRenderOptions } from 'expo-router/ui';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import { Screen } from 'react-native-screens';

import { ScreenEnter } from '@/navigation/ScreenEnter';
import { motion } from '@/theme/tokens';

const { tab } = motion.screen;

/**
 * `TabSlot` render override: tab switches are a fade-through (Material motion), the pattern for
 * destinations in a bottom bar and the one gamified apps use between their tabs. Tabs are siblings
 * with no hierarchy, so nothing slides sideways or pushes.
 *
 * The outgoing tab leaves at once and the arriving one fades in over the shell's own background
 * while growing from `fromScale`. Its growth rides the selected chip's spring (`tabBar.chip`) and
 * its fade lands with the chip's label, so the bar and the screen read as one movement.
 *
 * Only the arriving screen animates, and it could not be otherwise: expo-router hardcodes
 * `hasTwoStates` on its `ScreenContainer`, which on iOS resolves to
 * `RNSScreenNavigationContainerView`, whose `updateContainer` sets the container's view
 * controllers to a single screen. The outgoing screen leaves the hierarchy in the same commit
 * that reveals the new one; that instant exit is the first half of the fade-through.
 *
 * Mirrors expo-router's `defaultTabsSlotRender` for the lazy and unmount rules so screens keep
 * the loading semantics they were configured with.
 */
export function renderTabScreen(
  descriptor: TabsDescriptor,
  { isFocused, loaded, detachInactiveScreens }: TabsSlotRenderOptions,
) {
  const { lazy = true, unmountOnBlur, freezeOnBlur } = descriptor.options;

  if (unmountOnBlur === true && !isFocused) {
    return null;
  }

  // Never navigated to: leave it unmounted rather than paying for a screen the user
  // has not asked for.
  if (lazy && !loaded && !isFocused) {
    return null;
  }

  return (
    <TabScreenTransition
      detachInactiveScreens={detachInactiveScreens}
      freezeOnBlur={freezeOnBlur}
      isFocused={isFocused}
      key={descriptor.route.key}
      skipInitialMotion={descriptor.route.name === 'home'}
    >
      {descriptor.render()}
    </TabScreenTransition>
  );
}

type TabScreenTransitionProps = PropsWithChildren<{
  readonly detachInactiveScreens: boolean;
  readonly freezeOnBlur: boolean | undefined;
  readonly isFocused: boolean;
  readonly skipInitialMotion: boolean;
}>;

/**
 * One tab screen and its entrance. The entrance starts from an effect, after the commit that
 * mounts and lays out a first visit, so that work lands on a still frame, not mid-motion.
 */
function TabScreenTransition({
  children,
  detachInactiveScreens,
  freezeOnBlur,
  isFocused,
  skipInitialMotion,
}: TabScreenTransitionProps) {
  // The launch sequence or root-stack fade already reveals the first Home frame.
  // Once Home loses focus, it animates like any other tab on the next visit.
  const [animateEntry, setAnimateEntry] = useState(!skipInitialMotion || !isFocused);
  useEffect(() => {
    if (!isFocused && !animateEntry) setAnimateEntry(true);
  }, [animateEntry, isFocused]);

  return (
    <Screen
      activityState={isFocused ? 2 : 0}
      enabled={detachInactiveScreens}
      freezeOnBlur={freezeOnBlur}
      style={[styles.screen, isFocused ? styles.focused : styles.unfocused]}
    >
      <ScreenEnter
        active={isFocused}
        fadeMs={animateEntry ? tab.fadeMs : undefined}
        fromScale={animateEntry ? tab.fromScale : 1}
        spring={motion.tabBar.chip}
      >
        {children}
      </ScreenEnter>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, position: 'relative', height: '100%' },
  focused: { zIndex: 1, display: 'flex', flexShrink: 0, flexGrow: 1 },
  unfocused: { zIndex: -1, display: 'none', flexShrink: 1, flexGrow: 0 },
});
