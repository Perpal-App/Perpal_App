import { createContext, useContext, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePageScrollHandler } from '@/navigation/tabs/pageScrollState';
import { colors } from '@/theme/tokens';

type AppScreenProps = {
  children: ReactNode;
  background?: ReactNode;
  /** Applies to the built-in scroll container, so it is ignored when `scroll` is false. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  /**
   * Set false when the screen brings its own scroller — a virtualized list
   * cannot live inside another vertical ScrollView. The safe area and keyboard
   * avoidance stay here either way, so a screen never reads insets itself.
   */
  scroll?: boolean;
  /**
   * Pinned under the scroll area for the life of the screen: a primary action
   * that must stay reachable whatever the content above it is doing.
   *
   * It is a sibling of the scroller rather than an overlay, so the scroll area
   * simply ends above it — content can never hide behind it and no screen has to
   * reserve padding for it. Sitting inside this component's SafeAreaView is also
   * what keeps it clear of the home indicator without reading an inset.
   */
  footer?: ReactNode;
  /**
   * Floated over the bottom of the scroll area rather than placed under it.
   *
   * The difference from `footer` is what happens behind it: a footer ends the scroll, an overlay lets
   * the content run beneath. Use it for chrome that needs the page visible through it — the same
   * arrangement the floating tab bar uses — and give the screen's content bottom padding equal to the
   * overlay's height, because an overlay cannot reserve the space itself.
   *
   * `box-none`, so the gaps around whatever is inside stay scrollable instead of masking a band of the
   * page behind an invisible wall.
   */
  overlay?: ReactNode;
  /**
   * Lets the scroll content run under the home indicator instead of stopping at the bottom safe
   * area, for a screen whose last block is a full-bleed surface or texture that must reach the
   * screen's edge. The inset is not dropped: the screen reads it with `useScreenBottomInset()` and
   * adds it to its last block's padding, so controls still clear the indicator.
   */
  bleedBottom?: boolean;
};

const BottomInsetContext = createContext(0);

/**
 * The bottom safe-area inset a `bleedBottom` screen must add to its last block. Zero on any other
 * screen, where `AppScreen` already applies it. AppScreen stays the one owner of the inset.
 */
export function useScreenBottomInset(): number {
  return useContext(BottomInsetContext);
}

/**
 * Safe-area-aware screen surface with a scroll fallback for small devices and
 * large accessibility text. Decorative backgrounds sit outside the scroll
 * content and never receive touches or screen-reader focus.
 */
export function AppScreen({
  children,
  background,
  contentContainerStyle,
  footer,
  overlay,
  scroll = true,
  bleedBottom = false,
}: AppScreenProps) {
  const insets = useSafeAreaInsets();
  const onScroll = usePageScrollHandler();

  return (
    <BottomInsetContext.Provider value={bleedBottom ? insets.bottom : 0}>
      <SafeAreaView
        style={styles.safeArea}
        edges={bleedBottom ? ['top', 'right', 'left'] : ['top', 'right', 'bottom', 'left']}
      >
        {background ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          >
            {background}
          </View>
        ) : null}

        {/* Keyboard avoidance is centralized here alongside the safe area: when
            the keyboard opens, the scroll area shrinks so flex-based screen
            layouts recompute and lift their content clear of the keypad. */}
        <KeyboardAvoidingView behavior="padding" style={styles.keyboardAvoider}>
          {scroll ? (
            <Animated.ScrollView
              bounces={false}
              contentContainerStyle={[styles.content, contentContainerStyle]}
              contentInsetAdjustmentBehavior="never"
              keyboardShouldPersistTaps="handled"
              // Scrolling down minimizes the floating tab bar. Outside the tab shell
              // the handler writes to a local value and nothing listens, so this is
              // safe on every screen.
              onScroll={onScroll}
              scrollEventThrottle={16}
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              {children}
            </Animated.ScrollView>
          ) : (
            children
          )}

          {footer}

          {overlay ? (
            <View pointerEvents="box-none" style={styles.overlay}>
              {overlay}
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </BottomInsetContext.Provider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  keyboardAvoider: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
  },
  // Inside the keyboard avoider rather than the safe area, so the overlay rises with the keypad the
  // same way the scroll area shrinks for it. Pinned to the bottom and left to size itself vertically.
  overlay: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
  },
});
