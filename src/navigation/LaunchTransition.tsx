import { StatusBar } from 'expo-status-bar';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';

import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { colors, spacing } from '@/theme/tokens';

// 0 → 717 ms: centered face blinks twice while the session restores.
// +420 ms after sign-in is laid out: the face and wave travel together as lavender fades.
const TIMING = { handoff: 420, recoverMissingBlinkEvent: 1300 } as const;

type Destination = 'pending' | 'auth' | 'app' | 'error';
type Phase = 'blink' | 'waiting' | 'handoff' | 'finished';

function useMascotLayout() {
  const frame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  return useMemo(() => {
    const usableWidth = frame.width - insets.left - insets.right;
    const usableHeight = frame.height - insets.top - insets.bottom;
    const units = Math.min(204, usableWidth * 0.52, usableHeight * 0.28) / 300;
    const heroTop = Math.max(spacing.md, Math.min(spacing.jumbo, usableHeight * 0.1));

    // Both exports use the same head coordinates. The face crop starts at (34, 16),
    // the wave crop at (0, 20). The face crop's center lands 114 units into the wave.
    return {
      faceWidth: 232 * units,
      faceHeight: 236 * units,
      waveWidth: 300 * units,
      waveHeight: 322 * units,
      heroTop,
      offsetX: (insets.left - insets.right) / 2,
      offsetY: frame.height / 2 - (insets.top + heroTop + 114 * units),
    };
  }, [frame, insets]);
}

type LaunchMotion = {
  progress: SharedValue<number>;
  phase: Phase;
  mascot: ReturnType<typeof useMascotLayout>;
  onSignInLayout: () => void;
};

const LaunchMotionContext = createContext<LaunchMotion | null>(null);

export function useLaunchMotion() {
  const value = useContext(LaunchMotionContext);
  if (value === null) throw new Error('Sign-in must render under LaunchTransition.');
  return value;
}

export function LaunchTransition({
  children,
  destination,
}: {
  children: ReactNode;
  destination: Destination;
}) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(reduceMotion ? 1 : 0);
  const [phase, setPhase] = useState<Phase>(reduceMotion ? 'waiting' : 'blink');
  const [signInLaidOut, setSignInLaidOut] = useState(false);
  const mascot = useMascotLayout();
  const { faceWidth, faceHeight, offsetX, offsetY } = mascot;
  const onSignInLayout = useCallback(() => setSignInLaidOut(true), []);
  const finishBlink = useCallback(() => {
    setPhase((current) => (current === 'blink' ? 'waiting' : current));
  }, []);
  const finishHandoff = useCallback(() => setPhase('finished'), []);

  useEffect(() => {
    if (phase !== 'blink') return;
    const recovery = setTimeout(finishBlink, TIMING.recoverMissingBlinkEvent);
    return () => clearTimeout(recovery);
  }, [finishBlink, phase]);

  useEffect(() => {
    if (destination === 'pending' || phase === 'finished') return;
    if (reduceMotion || destination !== 'auth') {
      progress.set(1);
      finishHandoff();
      return;
    }

    if (phase !== 'waiting' || !signInLaidOut) return;
    setPhase('handoff');
    progress.set(
      withTiming(1, { duration: TIMING.handoff, easing: Easing.inOut(Easing.cubic) }, (done) => {
        if (done) runOnJS(finishHandoff)();
      }),
    );
  }, [destination, finishHandoff, phase, progress, reduceMotion, signInLaidOut]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: 1 - interpolate(progress.value, [0, 0.75], [0, 1], Extrapolation.CLAMP),
  }));
  const faceStyle = useAnimatedStyle(() => ({
    opacity: 1 - interpolate(progress.value, [0.2, 0.68], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateX: offsetX * progress.value },
      { translateY: -offsetY * progress.value },
    ],
  }));

  const showSplash = phase !== 'finished' && (
    destination === 'pending' || (destination === 'auth' && !reduceMotion)
  );
  const context = useMemo(
    () => ({ progress, phase, mascot, onSignInLayout }),
    [progress, phase, mascot, onSignInLayout],
  );

  return (
    <LaunchMotionContext.Provider value={context}>
      <View style={styles.container}>
        <View
          accessibilityElementsHidden={showSplash}
          importantForAccessibility={showSplash ? 'no-hide-descendants' : 'auto'}
          pointerEvents={showSplash ? 'none' : 'auto'}
          style={styles.container}
        >
          {children}
        </View>
        {showSplash ? (
          <View
            accessible
            accessibilityLabel="Starting Perpal"
            accessibilityRole="progressbar"
            style={styles.overlay}
          >
            <StatusBar style="dark" />
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                styles.backdrop,
                !reduceMotion && backdropStyle,
              ]}
            />
            <Animated.View style={!reduceMotion && faceStyle}>
              <PerpalMascotMotion
                height={faceHeight}
                onFinish={finishBlink}
                playing={phase === 'blink'}
                variant="blink"
                width={faceWidth}
              />
            </Animated.View>
          </View>
        ) : null}
      </View>
    </LaunchMotionContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  backdrop: { backgroundColor: colors.launchLavender },
});
