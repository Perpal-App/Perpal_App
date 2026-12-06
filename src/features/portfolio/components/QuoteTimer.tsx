import { useEffect } from 'react';
import { StyleSheet, TextInput, type TextInputProps } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const SIZE = 18;
const STROKE = 3;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const { quoteTimer } = motion;

/**
 * Seconds until the quote refreshes, as a small game timer (and a centred loader from the moment it
 * reaches zero, or while a quote is being fetched, until a fresh one lands): a ring that drains and turns from green
 * through gold to red as time runs out, and the seconds beside it. When a new quote lands, the ring
 * refills and the pill gives a little pop. All of it on the UI thread: the ring's dash and colour and
 * the seconds' text are animated props driven by one shared clock, so the countdown costs no React
 * render. With reduced motion, the seconds still count down and the ring stays still.
 */
export function QuoteTimer({
  expiresAtMs,
  refreshing,
  totalMs,
}: {
  readonly expiresAtMs: number | null;
  /** A new quote is being fetched: the countdown cross-fades into a spinning arc until it lands. */
  readonly refreshing: boolean;
  readonly totalMs: number;
}) {
  const reduceMotion = useReducedMotion();
  const remaining = useSharedValue(0);
  const pop = useSharedValue(1);
  const loading = useSharedValue(refreshing ? 1 : 0);
  const spin = useSharedValue(0);
  // Loading while a quote is fetched, or while there is none yet; a fresh quote with time left ends it.
  const waiting = refreshing || expiresAtMs === null || expiresAtMs <= Date.now();
  useEffect(() => {
    loading.set(withTiming(waiting ? 1 : 0, { duration: quoteTimer.fadeMs }));
  }, [loading, waiting]);
  // Run the spinner only while a quote is being fetched.
  useEffect(() => {
    if (reduceMotion || !waiting) return undefined;
    spin.set(0);
    spin.set(withRepeat(withTiming(360, { duration: quoteTimer.spinMs, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(spin);
  }, [reduceMotion, spin, waiting]);
  useEffect(() => {
    if (expiresAtMs === null) return;
    const left = Math.max(0, Math.min(totalMs, expiresAtMs - Date.now()));
    remaining.set(left);
    // The moment it reaches zero the loader takes over, on the UI thread: the quote has expired, and
    // there is no frame of "0s" while the refresh request is being started.
    remaining.set(withTiming(0, { duration: left, easing: Easing.linear, reduceMotion: ReduceMotion.Never }, (done) => {
      if (done === true) loading.set(withTiming(1, { duration: quoteTimer.fadeMs }));
    }));
    if (!reduceMotion) pop.set(withSequence(withTiming(quoteTimer.popScale, { duration: quoteTimer.popInMs }), withSpring(1, quoteTimer.settle)));
    return () => cancelAnimation(remaining);
  }, [expiresAtMs, loading, pop, reduceMotion, remaining, totalMs]);

  const ringProps = useAnimatedProps(() => {
    const share = reduceMotion ? 1 : Math.min(Math.max(remaining.get() / totalMs, 0), 1);
    return {
      strokeDashoffset: CIRCUMFERENCE * (1 - share),
      stroke: interpolateColor(share, [0, 0.25, 0.6, 1], [light.filterTone.red.ink, light.filterTone.gold.ink, light.filterTone.green.ink, light.filterTone.green.ink]),
    };
  });
  const secondsProps = useAnimatedProps(() => {
    const text = `${Math.ceil(remaining.get() / 1000)}s`;
    return { text, defaultValue: text } as TextInputProps;
  });
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.get() }] }));
  const countdownStyle = useAnimatedStyle(() => ({ opacity: 1 - loading.get() }));
  const spinnerStyle = useAnimatedStyle(() => ({ opacity: loading.get() }));
  const spinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.get()}deg` }] }));

  return (
    <Animated.View
      accessibilityLabel={waiting ? 'Getting a new quote' : `Quote refreshes every ${Math.round(totalMs / 1000)} seconds`}
      accessibilityLiveRegion="polite"
      accessible
      style={[styles.pill, popStyle]}
    >
      {/* The countdown: the draining ring and the seconds. */}
      <Animated.View style={[styles.countdown, countdownStyle]}>
        <Svg height={SIZE} width={SIZE}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} fill="none" r={RADIUS} stroke={colors.border} strokeWidth={STROKE} />
          <AnimatedCircle
            animatedProps={ringProps}
            cx={SIZE / 2}
            cy={SIZE / 2}
            fill="none"
            r={RADIUS}
            strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            strokeLinecap="round"
            strokeWidth={STROKE}
            // From twelve o'clock, draining clockwise.
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        </Svg>
        <AnimatedTextInput
          animatedProps={secondsProps}
          defaultValue={`${Math.round(totalMs / 1000)}s`}
          editable={false}
          importantForAccessibility="no"
          style={styles.seconds}
        />
      </Animated.View>
      {/* The loader alone, centred in the same pill: a violet quarter arc spinning on a grey ring. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loader, spinnerStyle]}>
        <Animated.View style={spinStyle}>
          <Svg height={SIZE} width={SIZE}>
            <Circle cx={SIZE / 2} cy={SIZE / 2} fill="none" r={RADIUS} stroke={colors.border} strokeWidth={STROKE} />
            <Circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              fill="none"
              r={RADIUS}
              stroke={light.caret}
              strokeDasharray={`${CIRCUMFERENCE / 4} ${CIRCUMFERENCE}`}
              strokeLinecap="round"
              strokeWidth={STROKE}
            />
          </Svg>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Reserve room for two digits at the default text size and let larger text expand it.
  pill: {
    minWidth: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + 2,
    paddingVertical: spacing.xxs,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  countdown: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + 2 },
  loader: { alignItems: 'center', justifyContent: 'center' },
  // 16.93:1 on white; tabular so the digits never shuffle.
  seconds: {
    ...typography.label,
    padding: 0,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
});
