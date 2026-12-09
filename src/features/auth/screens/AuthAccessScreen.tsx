import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { SuccessView } from '@/components/feedback/SuccessView';
import { AppScreen } from '@/components/layout/AppScreen';
import { PresenceView } from '@/components/motion/PresenceView';
import { AuthFlowCard } from '@/features/auth/components/AuthFlowCard';
import { AuthBrandHeader } from '@/features/auth/components/AuthBrandHeader';
import { AuthOrbit } from '@/features/auth/components/AuthOrbit';
import { AuthSparkles } from '@/features/auth/components/AuthSparkles';
import { cloudEdgePath } from '@/features/auth/components/cloudEdge';
import { useAuthHandoff } from '@/navigation/authHandoff';
import { markTabEntryRequested } from '@/navigation/tabs/tabEntryWork';
import { useLaunchMotion } from '@/navigation/LaunchTransition';
import { useAppActive } from '@/navigation/useAppActive';
import { dismissAppToast, readAppToast, showAppToast } from '@/storage/appToast';
import { layout, light, motion, radii, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

const SUCCESS_SHEET_TRAVEL = 48;
// Height of the cloud the sheet's top edge rises into.
const HILL = dp(72);
// Where `light.authStage`'s four steps sit, as a share of the screen: near white across the top third,
// then a gentle deepening that reaches its softest lavender about where the cloud rises, and holds there.
const STAGE_STOPS = [0, 0.3, 0.52, 0.68] as const;
// The brand block rises this far as it fades in, a beat after the character lands.
const BRAND_TRAVEL = dp(12);
// Until the sheet reports its height, assume it is tall enough to start fully below the screen.
const UNMEASURED_TRAVEL = 900;
// Let the top settle when the sheet's content changes height.
const RESIZE = LinearTransition.springify().duration(420).dampingRatio(0.85);
// The form leaving on a sign-in: an exit, so quicker than the success card's rise, and eased out of rest.
const HANDOFF_FADE = { duration: motion.actionCard.closeMs, easing: Easing.in(Easing.cubic) } as const;

/**
 * Bottom-anchored sign-in: the character, logo, and tagline centred on a plain solid stage, and the
 * form on a white sheet whose top edge curves up into a gentle hill. The stage takes whatever
 * height the sheet leaves; on a short window there is none and the screen scrolls instead of
 * shrinking the form.
 */
export function AuthAccessScreen() {
  const { isAwaitingEntry, confirmEntry } = useAuthHandoff();
  const enterApp = useCallback(() => {
    markTabEntryRequested();
    confirmEntry();
  }, [confirmEntry]);
  // A sign-in in a browser tab or a wallet app lands while the app is still coming back to the front;
  // the success card waits for the first settled frame after that, so it never rises under the return.
  const appActive = useAppActive();
  const presentEntry = isAwaitingEntry && appActive;
  const handoffOut = useSharedValue(0);
  const { phase, mascot, heroIn, reveal, onHeroLayout } = useLaunchMotion();
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (!isAwaitingEntry) {
      handoffOut.set(0);
      return;
    }
    if (!appActive) return;
    handoffOut.set(reduceMotion ? 1 : withTiming(1, HANDOFF_FADE));
  }, [appActive, handoffOut, isAwaitingEntry, reduceMotion]);
  const { width } = useWindowDimensions();
  const windowWidth = width;
  const cloud = useMemo(() => cloudEdgePath(windowWidth, HILL), [windowWidth]);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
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
  // On a sign-in it fades out where it is while the success card rises over it.
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: 1 - handoffOut.get(),
    transform: [{ translateY: (1 - reveal.get()) * sheetTravel.get() }],
  }));
  const baseStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(0, 1 - reveal.get()) * baseTravel.get() }],
  }));

  const background = (
    <View style={styles.backdrop}>
      {/* The stage's colour, top to bottom, behind the status bar and the mascot. */}
      <LinearGradient colors={light.authStage} end={{ x: 0.5, y: 1 }} locations={STAGE_STOPS} start={{ x: 0.5, y: 0 }} style={StyleSheet.absoluteFill} />
      <Animated.View onLayout={measureBase} style={[styles.backdropBase, baseStyle]} />
    </View>
  );

  return (
    <AppScreen background={background}>
      <StatusBar style="dark" />
      <View style={styles.page}>
        <View
          onLayout={(event) => {
            const { width: stageWidth, height } = event.nativeEvent.layout;
            setStageSize((size) => size !== null && size.width === stageWidth && size.height === height ? size : { width: stageWidth, height });
          }}
          style={styles.stage}
        >
          {stageSize === null ? null : (
            <>
              <AuthSparkles appear={heroIn} stage={stageSize} />
              <AuthOrbit appear={heroIn} bottomInset={HILL} stage={stageSize} />
            </>
          )}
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
        {/* Kept mounted and in the layout through the handoff, only faded: taking it out let the stage grow
            into its place, and the mascot and logo dropped the moment a sign-in landed. */}
        <Animated.View
          {...resize}
          accessibilityElementsHidden={isAwaitingEntry}
          importantForAccessibility={isAwaitingEntry ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isAwaitingEntry ? 'none' : 'auto'}
        >
            <Animated.View onLayout={measureSheet} style={[styles.sheet, sheetStyle]}>
              {/* A cloud's uneven puffs, drawn at the window's width so they keep their round shape. */}
              <Svg
                accessibilityElementsHidden
                height={HILL}
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                style={styles.hill}
                width={windowWidth}
              >
                <Path d={cloud} fill={light.sheet} />
              </Svg>
              <View style={[styles.sheetContent, { paddingHorizontal: gutter }]}>
                <AuthFlowCard onMessageChange={onMessageChange} />
              </View>
            </Animated.View>
        </Animated.View>
        <PresenceView
          duration={motion.fade.duration}
          style={styles.scrim}
          toOpacity={0.4}
          visible={presentEntry}
        />
        <PresenceView
          accessibilityViewIsModal
          offsetY={SUCCESS_SHEET_TRAVEL}
          style={styles.successSheet}
          visible={presentEntry}
        >
          <View style={styles.successCard}>
            <View style={styles.successContent}>
              <SuccessView
                actionLabel="Let’s go"
                onAction={enterApp}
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
  },
  backdropBase: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    // Only as high as the sheet always reaches, so the stage's gradient shows through above it.
    height: '25%',
    backgroundColor: light.sheet,
  },
  page: {
    flexGrow: 1,
  },
  // Plain and solid; the character and brand centre in whatever height the sheet leaves, with the
  // hill's rise added below so nothing sits on it.
  stage: {
    flexGrow: 1,
    // The outer ring runs off the screen; the stage clips it.
    overflow: 'hidden',
    alignItems: 'center',
    // The mascot and the title sit at the foot of the stage, the title just above the cloud, so the open
    // space above is the icons'.
    justifyContent: 'flex-end',
    paddingTop: spacing.xl,
    paddingBottom: HILL + spacing.xs,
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
