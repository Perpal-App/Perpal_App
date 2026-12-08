import { StatusBar } from 'expo-status-bar';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { PerpalWordmark } from '@/components/brand/PerpalWordmark';
import { launchWordmark } from '@/theme/palette';
import { colors, light, motion } from '@/theme/tokens';
import { dp } from '@/theme/density';

// 0 → 717 ms: the centred face blinks twice while the session restores. Then, on the UI thread, a
// fade-through: the face squashes and shrinks into the centre as the next screen's surface grows
// out of it, and the character pops in on the frame the surface covers the screen.
const RECOVER_MISSING_BLINK_MS = 1300;
const { launch } = motion;
const ANDROID = Platform.OS === 'android';
// Drawn small and scaled up, so the reveal is a transform rather than a growing layout box.
const BLOB_SIZE = dp(120);
const BLOB_EASING = Easing.bezierFn(0.3, 0, 0.1, 1);
const SQUASH_EASING = Easing.out(Easing.quad);
// Swells a touch before it goes, so the exit reads as a pop rather than a fade.
const EXIT_EASING = Easing.in(Easing.back(1.8));

/**
 * One logical size on every phone. The mascot is decoration, so it is capped rather than scaled
 * from the window: short screens scroll instead of shrinking the form.
 */
const WAVE_WIDTH = 176;
const UNITS = WAVE_WIDTH / 300;
const MASCOT = {
  waveWidth: WAVE_WIDTH,
  waveHeight: 322 * UNITS,
  faceWidth: 232 * UNITS * 1.3,
  faceHeight: 236 * UNITS * 1.3,
} as const;

type Destination = 'pending' | 'auth' | 'app' | 'error';
type Phase = 'blink' | 'waiting' | 'revealing' | 'finished';

type LaunchMotion = {
  phase: Phase;
  mascot: typeof MASCOT;
  /** Springs 0 → ~1 as the sign-in character pops in. */
  heroIn: SharedValue<number>;
  /** Springs 0 → ~1 as the sign-in content rises in a beat behind the character. */
  reveal: SharedValue<number>;
  /** Sign-in reports its first layout, so the pop never starts before there is a screen to show. */
  onHeroLayout: () => void;
  onAppLayout: (event: LayoutChangeEvent) => void;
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
  const [phase, setPhase] = useState<Phase>(reduceMotion ? 'waiting' : 'blink');
  const [heroReady, setHeroReady] = useState(false);
  const [appReady, setAppReady] = useState(false);
  const [coverScale, setCoverScale] = useState(0);
  const started = useRef(false);

  const squash = useSharedValue(0);
  const faceScale = useSharedValue(1);
  const blob = useSharedValue(0);
  const wobble = useSharedValue(0);
  const overlayOpacity = useSharedValue(1);
  const coverOpacity = useSharedValue(0);
  const heroIn = useSharedValue(reduceMotion ? 1 : 0);
  const reveal = useSharedValue(reduceMotion ? 1 : 0);

  const onHeroLayout = useCallback(() => setHeroReady(true), []);
  const onAppLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    if (nativeEvent.layout.width > 0 && nativeEvent.layout.height > 0) setAppReady(true);
  }, []);
  const finishBlink = useCallback(() => {
    setPhase((current) => (current === 'blink' ? 'waiting' : current));
  }, []);
  const finish = useCallback(() => setPhase('finished'), []);
  // Height feeds a transform scale only, never a layout size.
  const measureOverlay = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    setCoverScale((Math.hypot(width, height) / BLOB_SIZE) * 1.08);
  }, []);

  useEffect(() => {
    if (phase !== 'blink') return;
    const recovery = setTimeout(finishBlink, RECOVER_MISSING_BLINK_MS);
    return () => clearTimeout(recovery);
  }, [finishBlink, phase]);

  useEffect(() => {
    if (destination === 'pending' || phase === 'finished' || started.current) return;
    if (reduceMotion || destination === 'error') {
      started.current = true;
      heroIn.set(1);
      reveal.set(1);
      finish();
      return;
    }
    if (phase !== 'waiting' || coverScale === 0) return;
    const toAuth = destination === 'auth';
    if (toAuth ? !heroReady : !appReady) return;
    started.current = true;
    setPhase('revealing');

    const play = (popHero: boolean, cover: number) => {
      'worklet';
      squash.set(withTiming(1, { duration: launch.squash.ms, easing: SQUASH_EASING }));
      faceScale.set(
        withDelay(launch.squash.ms, withTiming(0, { duration: launch.exitMs, easing: EXIT_EASING })),
      );
      wobble.set(
        withDelay(
          launch.blobDelayMs,
          withSequence(withTiming(1, { duration: 0 }), withSpring(0, launch.wobbleSpring)),
        ),
      );
      blob.set(
        withDelay(
          launch.blobDelayMs,
          withTiming(cover, { duration: launch.blobMs, easing: BLOB_EASING }, (finished) => {
            if (!finished) return;
            if (!popHero) {
              // At full coverage Android can fade one solid view instead of compositing the splash tree.
              if (ANDROID) {
                coverOpacity.set(1);
                overlayOpacity.set(0);
              }
              const fade = ANDROID ? coverOpacity : overlayOpacity;
              fade.set(
                withTiming(0, { duration: launch.fadeMs }, (faded) => {
                  if (faded) runOnJS(finish)();
                }),
              );
              return;
            }
            // The surface now covers everything and matches the sign-in stage (its sheet is still
            // below the screen), so dropping the overlay on this frame is invisible. The face is
            // already gone: the character pops in alone and the sheet slides up under it.
            overlayOpacity.set(0);
            heroIn.set(withSpring(1, launch.pop));
            reveal.set(withDelay(launch.enterDelayMs, withSpring(1, launch.enter)));
            runOnJS(finish)();
          }),
        ),
      );
    };
    runOnUI(play)(toAuth, coverScale);
  }, [
    appReady, blob, coverOpacity, coverScale, destination, faceScale, finish, heroIn, heroReady, overlayOpacity, phase,
    reduceMotion, reveal, squash, wobble,
  ]);

  useEffect(() => {
    if (phase !== 'revealing') return;
    // If Android interrupts the native completion callback, reveal the laid-out screen anyway.
    const recovery = setTimeout(() => {
      heroIn.set(1);
      reveal.set(1);
      finish();
    }, launch.blobDelayMs + launch.blobMs + launch.fadeMs + launch.recoverMs);
    return () => clearTimeout(recovery);
  }, [finish, heroIn, phase, reveal]);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlayOpacity.get() }));
  const coverStyle = useAnimatedStyle(() => ({ opacity: coverOpacity.get() }));
  // The system splash shows only the face, so the wordmark fades in once React draws, rather than
  // popping in, and leaves with the face: it fades as the face shrinks away.
  const wordmarkIn = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    wordmarkIn.set(withTiming(1, { duration: launch.fadeMs, easing: Easing.out(Easing.quad) }));
  }, [wordmarkIn]);
  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: Math.min(wordmarkIn.get(), Math.min(Math.max(faceScale.get(), 0), 1)),
  }));
  const insets = useSafeAreaInsets();
  const blobStyle = useAnimatedStyle(() => {
    const size = blob.get();
    const jiggle = wobble.get() * launch.blobWobble;
    return {
      transform: [{ scaleX: size * (1 + jiggle) }, { scaleY: size * (1 - jiggle) }],
    };
  });
  const faceStyle = useAnimatedStyle(() => {
    const s = squash.get();
    const scale = faceScale.get();
    return {
      transform: [
        // Sink a little while squashed so the face reads as pressing down before it pops.
        { translateY: s * MASCOT.faceHeight * 0.04 },
        { scaleX: scale * (1 + s * launch.squash.scaleX) },
        { scaleY: scale * (1 - s * launch.squash.scaleY) },
      ],
    };
  });

  const showSplash =
    phase !== 'finished' && destination !== 'error' && !(reduceMotion && destination !== 'pending');
  // Mounting the signed-in tree during native playback can drop frames on Android.
  const waitingToMountApp = ANDROID && destination === 'app' && phase === 'blink';
  const blobColor = destination === 'app' ? colors.background : light.stage;

  const context = useMemo(
    () => ({ phase, mascot: MASCOT, heroIn, reveal, onHeroLayout, onAppLayout }),
    [phase, heroIn, reveal, onHeroLayout, onAppLayout],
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
          {waitingToMountApp ? null : children}
        </View>
        {showSplash ? (
          <Animated.View
            accessible
            accessibilityLabel="Starting Perpal"
            accessibilityRole="progressbar"
            onLayout={measureOverlay}
            pointerEvents="none"
            style={[styles.overlay, overlayStyle]}
          >
            <StatusBar style="dark" />
            <View style={[StyleSheet.absoluteFill, styles.backdrop]} />
            {/* Under the blob, so the growing surface covers it as the scene changes. Navigation
                chrome over every screen, so it reads the bottom inset itself, like the tab bar. */}
            <Animated.View
              style={[styles.wordmark, { bottom: insets.bottom + WORDMARK_BOTTOM }, wordmarkStyle]}
            >
              <PerpalWordmark color={launchWordmark} width={WORDMARK_WIDTH} />
            </Animated.View>
            <Animated.View style={[styles.blob, { backgroundColor: blobColor }, blobStyle]} />
            <Animated.View style={[styles.face, faceStyle]}>
              {/* Rasterize the small Android blink in Lottie to avoid compiling path shaders at launch. */}
              <PerpalMascotMotion
                height={MASCOT.faceHeight}
                onFinish={finishBlink}
                playing={phase === 'blink'}
                renderMode={ANDROID ? 'SOFTWARE' : undefined}
                variant="blink"
                width={MASCOT.faceWidth}
              />
            </Animated.View>
          </Animated.View>
        ) : null}
        {showSplash && ANDROID && destination === 'app' ? (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: blobColor }, coverStyle]} />
        ) : null}
      </View>
    </LaunchMotionContext.Provider>
  );
}

/** The wordmark at the foot of the splash: 100 wide (about a quarter of the screen, as Coinbase and Duolingo size theirs), 40 above the home indicator. */
const WORDMARK_WIDTH = dp(100);
const WORDMARK_BOTTOM = dp(40);

const styles = StyleSheet.create({
  container: { flex: 1 },
  wordmark: { position: 'absolute', alignSelf: 'center' },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  backdrop: { backgroundColor: colors.launchBackdrop },
  blob: {
    position: 'absolute',
    width: BLOB_SIZE,
    height: BLOB_SIZE,
    borderRadius: BLOB_SIZE / 2,
    transform: [{ scale: 0 }],
  },
  // Above the blob, so the surface grows out from behind the face.
  face: { zIndex: 1 },
});
