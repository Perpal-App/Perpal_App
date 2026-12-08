import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  LayoutAnimationConfig,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { SuccessView } from '@/components/feedback/SuccessView';
import { AppScreen } from '@/components/layout/AppScreen';
import { PresenceView } from '@/components/motion/PresenceView';
import { AuthFlowCard } from '@/features/auth/components/AuthFlowCard';
import { AuthBrandHeader } from '@/features/auth/components/AuthBrandHeader';
import { useAuthHandoff } from '@/navigation/authHandoff';
import { useLaunchMotion } from '@/navigation/LaunchTransition';
import { dismissAppToast, readAppToast, showAppToast } from '@/storage/appToast';
import { layout, light, motion, radii, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

const SUCCESS_SHEET_TRAVEL = 48;
// Height of the gentle hill the sheet's top edge rises into.
const HILL = dp(28);
// The brand block rises this far as it fades in, a beat after the character lands.
const BRAND_TRAVEL = dp(12);
// Until the sheet reports its height, assume it is tall enough to start fully below the screen.
const UNMEASURED_TRAVEL = 900;
// When a step changes the sheet's height, the sheet's top glides to its new place instead of jumping.
const RESIZE = LinearTransition.springify().duration(420).dampingRatio(0.85);

/**
 * Bottom-anchored sign-in: the character, logo, and tagline centred on a plain solid stage, and the
 * form on a white sheet whose top edge curves up into a gentle hill. The stage takes whatever
 * height the sheet leaves; on a short window there is none and the screen scrolls instead of
 * shrinking the form.
 */
export function AuthAccessScreen() {
  const { isAwaitingEntry, confirmEntry } = useAuthHandoff();
  const { phase, mascot, heroIn, reveal, onHeroLayout } = useLaunchMotion();
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  // A narrow window buys form width back from the margin, not from the controls.
  const gutter = width < layout.compactWidth ? layout.screenPaddingCompact : layout.screenPadding;
  // Mounted after launch (for example after signing out): there is no splash to hand over from,
  // so the screen runs the same entrance on its own.
  const [mountedAfterLaunch] = useState(phase === 'finished');
  // Sign-in errors go through the app's one toast. Clearing the error (the user edits the field, or
  // the form leaves) takes down the toast it raised, and only that one.
  const raisedToast = useRef<number | null>(null);
  const onMessageChange = useCallback((message: string | null) => {
    if (message === null) {
      if (raisedToast.current !== null) dismissAppToast(raisedToast.current);
      raisedToast.current = null;
      return;
    }
    showAppToast({ message, outcome: 'error' });
    raisedToast.current = readAppToast()?.id ?? null;
  }, []);
  // Off while the splash is up, so the first layout never animates under it.
  const resize = phase === 'finished' ? { layout: RESIZE } : null;
  // Measured heights drive the slide only, as transforms. They never size anything.
  const sheetTravel = useSharedValue(UNMEASURED_TRAVEL);
  const baseTravel = useSharedValue(UNMEASURED_TRAVEL);
  const measureSheet = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => sheetTravel.set(nativeEvent.layout.height + HILL),
    [sheetTravel],
  );
  const measureBase = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => baseTravel.set(nativeEvent.layout.height),
    [baseTravel],
  );

  useEffect(() => {
    if (!mountedAfterLaunch) return;
    if (reduceMotion) {
      heroIn.set(1);
      reveal.set(1);
      return;
    }
    heroIn.set(0);
    reveal.set(0);
    heroIn.set(withSpring(1, motion.launch.pop));
    reveal.set(withDelay(motion.launch.enterDelayMs, withSpring(1, motion.launch.enter)));
  }, [heroIn, mountedAfterLaunch, reduceMotion, reveal]);

  // Pops up from its feet with an overshoot; the opacity only hides the first few frames.
  const heroStyle = useAnimatedStyle(() => {
    const value = heroIn.get();
    const { popFrom, popFadeMs, pop } = motion.launch;
    return {
      opacity: interpolate(value, [0, popFadeMs / pop.duration], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale: popFrom + (1 - popFrom) * value }],
    };
  });
  // Follows the sheet's spring, so the brand settles as the form arrives rather than on its own beat.
  const brandStyle = useAnimatedStyle(() => {
    const value = reveal.get();
    return {
      opacity: interpolate(value, [0, 0.6], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateY: (1 - Math.min(value, 1)) * BRAND_TRAVEL }],
    };
  });
  // The sheet springs up from below the screen and may overshoot a little; the white base under the
  // home indicator follows it but is clamped at rest, so the overshoot never opens a gap below it.
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - reveal.get()) * sheetTravel.get() }],
  }));
  const baseStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(0, 1 - reveal.get()) * baseTravel.get() }],
  }));

  const background = (
    <View style={styles.backdrop}>
      <Animated.View onLayout={measureBase} style={[styles.backdropBase, baseStyle]} />
    </View>
  );

  return (
    <AppScreen background={background}>
      <StatusBar style="dark" />
      <View style={styles.page}>
        <View style={styles.stage}>
          <Animated.View
            onLayout={onHeroLayout}
            style={[
              styles.hero,
              { width: mascot.waveWidth, height: mascot.waveHeight },
              heroStyle,
            ]}
          >
            <PerpalMascotMotion
              height={mascot.waveHeight}
              playing={phase === 'finished'}
              variant="wave"
              width={mascot.waveWidth}
            />
          </Animated.View>
          <Animated.View style={[styles.brand, { paddingHorizontal: gutter }, brandStyle]}>
            <AuthBrandHeader />
          </Animated.View>
        </View>
        {isAwaitingEntry ? null : (
          <Animated.View {...resize}>
            <Animated.View onLayout={measureSheet} style={[styles.sheet, sheetStyle]}>
              <Svg
                accessibilityElementsHidden
                height={HILL}
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                preserveAspectRatio="none"
                style={styles.hill}
                viewBox="0 0 100 28"
                width="100%"
              >
                <Path d="M0 28 Q50 -28 100 28 Z" fill={light.sheet} />
              </Svg>
              {/* The first step is in place before the sheet rises; only later steps spring in. */}
              <LayoutAnimationConfig skipEntering>
                <View style={[styles.sheetContent, { paddingHorizontal: gutter }]}>
                  <AuthFlowCard onMessageChange={onMessageChange} />
                </View>
              </LayoutAnimationConfig>
            </Animated.View>
          </Animated.View>
        )}
        <PresenceView
          duration={motion.fade.duration}
          style={styles.scrim}
          toOpacity={0.4}
          visible={isAwaitingEntry}
        />
        <PresenceView
          accessibilityViewIsModal
          offsetY={SUCCESS_SHEET_TRAVEL}
          style={styles.successSheet}
          visible={isAwaitingEntry}
        >
          <View style={styles.successCard}>
            <View style={styles.successContent}>
              <SuccessView
                actionLabel="Let’s go"
                onAction={confirmEntry}
                title="You’re in"
              />
            </View>
          </View>
        </PresenceView>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  // Stage colour behind the status bar; white behind the home indicator, under the sheet.
  backdrop: {
    flex: 1,
    backgroundColor: light.stage,
  },
  backdropBase: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    height: '50%',
    backgroundColor: light.sheet,
  },
  page: {
    flexGrow: 1,
  },
  // Plain and solid; the character and brand centre in whatever height the sheet leaves, with the
  // hill's rise added below so nothing sits on it.
  stage: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: light.stage,
    paddingTop: spacing.xl,
    paddingBottom: HILL + spacing.md,
  },
  brand: {
    alignSelf: 'stretch',
    marginTop: spacing.md,
  },
  hero: {
    alignItems: 'center',
    transformOrigin: 'bottom',
  },
  sheet: {
    backgroundColor: light.sheet,
  },
  hill: {
    position: 'absolute',
    right: 0,
    bottom: '100%',
    left: 0,
  },
  sheetContent: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: dp(440),
    paddingTop: spacing.xs,
    paddingBottom: spacing.lg,
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: light.scrim,
  },
  // The same white sheet as the form it replaces, with rounded top corners. It sits on the white
  // base under the home indicator, so there is no seam below it.
  successCard: {
    backgroundColor: light.sheet,
    borderTopLeftRadius: radii.panel,
    borderTopRightRadius: radii.panel,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
  },
  successContent: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: dp(440),
  },
  successSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
