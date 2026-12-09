import { useCallback, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Platform, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useLaunchMotion } from '@/navigation/LaunchTransition';

type SpringConfig = { readonly duration: number; readonly dampingRatio: number };

type ScreenEnterProps = PropsWithChildren<{
  /** Plays the entrance when this turns true; rewinds, unseen, when it turns false. */
  readonly active: boolean;
  /** The scale the screen grows from. */
  readonly fromScale: number;
  /** Duration-based spring for the growth. */
  readonly spring: SpringConfig;
  /** Fade the screen in over this many ms. Leave out when the navigator already fades it. */
  readonly fadeMs?: number | undefined;
  /**
   * Listens for this screen being taken off (a pop), and gets the exit to play: the screen eases a touch
   * smaller and fades over `exit.ms`, on the UI thread, so going back is the arrival in reverse.
   */
  readonly onLeave?: ((leave: () => void, stay: () => void) => () => void) | undefined;
  readonly exit?: { readonly ms: number; readonly toScale: number } | undefined;
}>;

const FADE_EASING = Easing.out(Easing.cubic);

/**
 * A full screen arriving: it grows from just under its size (and fades in, when asked), the incoming
 * half of Material's fade-through and shared-axis Z patterns. Transform and opacity only, driven on
 * the UI thread; JavaScript starts it and hears that it finished.
 *
 * While a fading screen settles it is drawn as one cached layer (a hardware texture on Android, a
 * rasterised layer on iOS), so fading a full screen of content composites one bitmap per frame
 * instead of redrawing every view through an offscreen pass. The cache is dropped the moment the
 * entrance ends, so live content is never held as a stale bitmap. Only this wrapper re-renders for
 * that; its children are the same elements and React skips them.
 *
 * Reduced motion: no growth; a fading screen still fades, so the change stays visible.
 */
export function ScreenEnter({ active, children, exit, fadeMs, fromScale, onLeave, spring }: ScreenEnterProps) {
  const { onAppLayout, phase } = useLaunchMotion();
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(active && !reduceMotion && fromScale !== 1 ? 0 : 1);
  const fade = useSharedValue(active && fadeMs !== undefined ? 0 : 1);
  // 0 while on screen; 1 once it has eased away on a pop.
  const leaving = useSharedValue(0);
  useEffect(() => {
    if (onLeave === undefined || exit === undefined || reduceMotion) return undefined;
    return onLeave(
      () => {
        leaving.set(withTiming(1, { duration: exit.ms, easing: Easing.in(Easing.cubic) }));
      },
      // Back on screen (its removal was stopped, or it was only ever covered): fully visible again.
      () => {
        cancelAnimation(leaving);
        leaving.set(0);
      },
    );
  }, [exit, leaving, onLeave, reduceMotion]);
  const [settling, setSettling] = useState(false);
  const fadeRun = useRef(0);
  const revealTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseTexture = useCallback((run: number) => {
    if (fadeRun.current !== run) return;
    clearTimeout(revealTimeout.current);
    setSettling(false);
  }, []);

  useEffect(() => {
    if (!active) {
      // Rewound while hidden, so the reset is never seen and the next arrival starts clean.
      setSettling(false);
      progress.set(reduceMotion || fromScale === 1 ? 1 : 0);
      fade.set(fadeMs === undefined ? 1 : 0);
      return undefined;
    }
    const run = ++fadeRun.current;
    if (fadeMs !== undefined) {
      setSettling(true);
      fade.set(
        withTiming(1, { duration: fadeMs, easing: FADE_EASING }, (finished) => {
          if (finished === true) runOnJS(releaseTexture)(run);
        }),
      );
      // An interrupted entrance must leave the focused screen visible and release its texture.
      revealTimeout.current = setTimeout(() => {
        if (fadeRun.current !== run) return;
        fade.set(1);
        releaseTexture(run);
      }, fadeMs * 2);
    } else {
      setSettling(false);
      fade.set(1);
    }
    progress.set(reduceMotion || fromScale === 1 ? 1 : withSpring(1, spring));
    return () => {
      fadeRun.current += 1;
      clearTimeout(revealTimeout.current);
      cancelAnimation(fade);
      cancelAnimation(progress);
    };
  }, [active, fade, fadeMs, fromScale, progress, reduceMotion, releaseTexture, spring]);

  const animatedStyle = useAnimatedStyle(() => {
    const out = leaving.get();
    const scale = (fromScale + (1 - fromScale) * progress.get()) * (1 - (1 - (exit?.toScale ?? 1)) * out);
    return { opacity: fade.get() * (1 - out), transform: [{ scale }] };
  });

  return (
    <Animated.View
      collapsable={false}
      onLayout={active && (phase === 'blink' || phase === 'waiting') ? onAppLayout : undefined}
      renderToHardwareTextureAndroid={Platform.OS === 'android' && phase === 'finished' && active && settling}
      shouldRasterizeIOS={Platform.OS === 'ios' && active && settling}
      style={[styles.fill, animatedStyle]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
