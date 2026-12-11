import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { bandTone, scaleColour, sentence } from '@/features/home/components/moodBands';
import type { FearGreedPoint } from '@/integrations/market-data/fearGreed';
import { colors, light, motion, neutral, spacing, typography } from '@/theme/tokens';

/** The plot's height; its width is the card's. Fixed, so the card's height never depends on the window. */
const HEIGHT = 120;
/** Room above and below the line, so its round caps and the dots are never cut by the plot's edge. */
const PAD_Y = 10;
const STROKE = 3;
const DOT = 12;
const DRAW = { duration: motion.mood.chartDrawMs, easing: Easing.out(Easing.cubic) } as const;

/**
 * Fear & Greed over the last 30 days, the way a phone's stock chart reads.
 *
 * - The line is coloured by the scale itself, red where the market was fearful up to green where it was
 *   greedy, so its colour says what its height says. The range fits the readings (rounded out to tens),
 *   so a quiet month still shows its shape instead of a flat line at the bottom of 0 to 100.
 * - Touch and drag along it to read any day: a cursor line and a dot snap to each day, the title row's
 *   right side shows that day's date, reading and band, and each new day ticks a light haptic. Lift to
 *   put it back. Horizontal drags only, so the card's own swipe-down still closes it.
 * - It draws in left to right as the card opens (a clipping window slides open over a line that does not
 *   move, two transforms on the UI thread), and today's dot pops as the line reaches it. Still under
 *   reduce motion.
 *
 * Fewer than two readings and the chart is not drawn at all.
 */
export function MoodChart({ history }: { readonly history: readonly FearGreedPoint[] }) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  // Oldest first, left to right.
  const points = useMemo(() => [...history].reverse(), [history]);
  const domain = useMemo(() => fitDomain(points), [points]);
  const xs = useMemo(() => points.map((_, index) => xAt(index, points.length, width)), [points, width]);
  const ys = useMemo(() => points.map((point) => yAt(point.value, domain)), [domain, points]);
  const path = useMemo(() => smoothPath(xs, ys), [xs, ys]);

  const progress = useSharedValue(reduceMotion ? 1 : 0);
  const endDot = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (width === 0) return;
    if (reduceMotion) {
      progress.set(1);
      endDot.set(1);
      return;
    }
    progress.set(0);
    endDot.set(0);
    progress.set(withTiming(1, DRAW));
    endDot.set(withDelay(motion.mood.chartDotDelayMs, withSpring(1, motion.mood.markerPop)));
  }, [endDot, path, progress, reduceMotion, width]);

  // The scrub, on the UI thread: which day is under the finger, and whether a finger is down.
  const scrub = useSharedValue(-1);
  const shown = useSharedValue(0);
  const gesture = useMemo(() => {
    const count = xs.length;
    const follow = (x: number) => {
      'worklet';
      if (count < 2) return;
      const first = xs[0]!;
      const last = xs[count - 1]!;
      const share = (Math.min(Math.max(x, first), last) - first) / (last - first);
      const index = Math.round(share * (count - 1));
      if (index === scrub.get()) return;
      scrub.set(index);
      runOnJS(pick)(index);
    };
    return Gesture.Pan()
      .maxPointers(1)
      .activeOffsetX([-6, 6])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        follow(event.x);
        shown.set(reduceMotion ? 1 : withTiming(1, { duration: motion.valueFadeMs }));
      })
      .onUpdate((event) => follow(event.x))
      .onFinalize(() => {
        scrub.set(-1);
        shown.set(reduceMotion ? 0 : withTiming(0, { duration: motion.valueFadeMs }));
        runOnJS(pick)(null);
      });
    function pick(index: number | null) {
      setActive(index);
      if (index !== null) void Haptics.selectionAsync();
    }
  }, [reduceMotion, scrub, shown, xs]);

  const windowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -width * (1 - progress.get()) }] }));
  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateX: width * (1 - progress.get()) }] }));
  const endDotStyle = useAnimatedStyle(() => ({
    opacity: endDot.get() * (1 - shown.get()),
    transform: [{ scale: endDot.get() }],
  }));
  const cursorStyle = useAnimatedStyle(() => {
    const index = scrub.get();
    return { opacity: index < 0 ? 0 : shown.get(), transform: [{ translateX: index < 0 ? 0 : xs[index] ?? 0 }] };
  });
  const scrubDotStyle = useAnimatedStyle(() => {
    const index = scrub.get();
    return {
      opacity: index < 0 ? 0 : shown.get(),
      transform: [
        { translateX: (index < 0 ? 0 : xs[index] ?? 0) - DOT / 2 },
        { translateY: (index < 0 ? 0 : ys[index] ?? 0) - DOT / 2 },
      ],
    };
  });

  if (points.length < 2) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const picked = active === null ? null : points[active] ?? null;
  const pickedTone = picked === null ? null : bandTone(picked.classification);
  const gradientStops = [0, 0.25, 0.5, 0.75, 1].map((at) => ({
    at,
    colour: scaleColour((domain.high - at * (domain.high - domain.low)) / 100),
  }));

  return (
    <View style={styles.root}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>Last 30 days</Text>
        {/* The scrubbed day, in place of nothing: the row's height never changes. */}
        {picked === null || pickedTone === null ? null : (
          <View style={styles.readout}>
            <Text style={styles.readoutDate}>{dayText(picked.atMs)}</Text>
            <Text style={[styles.readoutValue, { color: pickedTone.deep }]}>
              {`${picked.value} ${sentence(picked.classification)}`}
            </Text>
          </View>
        )}
      </View>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityHint="Touch and drag to read each day"
          accessibilityLabel={`Fear and Greed over ${points.length} days, from ${first.value} to ${last.value}`}
          accessible
          onLayout={(event: LayoutChangeEvent) => {
            const next = Math.round(event.nativeEvent.layout.width);
            if (next !== width) setWidth(next);
          }}
          style={styles.plot}
        >
          {width === 0 ? null : (
            <>
              <Svg height={HEIGHT} style={StyleSheet.absoluteFill} width={width}>
                {[0.25, 0.5, 0.75].map((share) => {
                  const y = PAD_Y + share * (HEIGHT - PAD_Y * 2);
                  return (
                    <Line
                      key={share}
                      stroke={light.chartGrid}
                      strokeDasharray="2 6"
                      strokeLinecap="round"
                      strokeWidth={1.5}
                      x1={0}
                      x2={width}
                      y1={y}
                      y2={y}
                    />
                  );
                })}
              </Svg>
              <Animated.View style={[styles.window, windowStyle]}>
                <Animated.View style={[styles.window, contentStyle]}>
                  <Svg height={HEIGHT} width={width}>
                    <Defs>
                      {/* The scale's colours down the plot's range: green at its top, red at its foot. */}
                      <LinearGradient gradientUnits="userSpaceOnUse" id="moodLine" x1={0} x2={0} y1={PAD_Y} y2={HEIGHT - PAD_Y}>
                        {gradientStops.map((stop) => <Stop key={stop.at} offset={stop.at} stopColor={stop.colour} />)}
                      </LinearGradient>
                    </Defs>
                    <Path
                      d={path}
                      fill="none"
                      stroke="url(#moodLine)"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={STROKE}
                    />
                  </Svg>
                </Animated.View>
              </Animated.View>
              <Animated.View pointerEvents="none" style={[styles.cursor, cursorStyle]} />
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.dot,
                  { left: xs[xs.length - 1]! - DOT / 2, top: ys[ys.length - 1]! - DOT / 2, backgroundColor: bandTone(last.classification).deep },
                  endDotStyle,
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[styles.dot, styles.scrubDot, { backgroundColor: pickedTone?.deep ?? colors.textPrimary }, scrubDotStyle]}
              />
            </>
          )}
        </View>
      </GestureDetector>
      <View style={styles.axis}>
        <Text style={styles.axisText}>{dayText(first.atMs)}</Text>
        <Text style={styles.axisText}>Today</Text>
      </View>
    </View>
  );
}

type Domain = { readonly low: number; readonly high: number };

/** The readings' range rounded out to tens, at least 20 tall, inside 0 to 100. */
function fitDomain(points: readonly FearGreedPoint[]): Domain {
  if (points.length === 0) return { low: 0, high: 100 };
  const values = points.map((point) => point.value);
  let low = Math.max(0, Math.floor((Math.min(...values) - 4) / 10) * 10);
  let high = Math.min(100, Math.ceil((Math.max(...values) + 4) / 10) * 10);
  if (high - low < 20) {
    high = Math.min(100, low + 20);
    low = Math.max(0, high - 20);
  }
  return { low, high };
}

/** Each day's x: evenly spaced across the width, the dot's half kept inside at both ends. */
function xAt(index: number, count: number, width: number): number {
  const inset = DOT / 2;
  return inset + (index / Math.max(1, count - 1)) * Math.max(0, width - inset * 2);
}

function yAt(value: number, domain: Domain): number {
  const share = (value - domain.low) / Math.max(1, domain.high - domain.low);
  return PAD_Y + (1 - share) * (HEIGHT - PAD_Y * 2);
}

/**
 * A monotone cubic through the readings (Fritsch–Carlson): smooth, and never above or below the readings
 * on either side of a segment, so it cannot invent a peak.
 */
function smoothPath(xs: readonly number[], ys: readonly number[]): string {
  const n = xs.length;
  if (n < 2 || xs[n - 1] === xs[0]) return '';
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) slopes.push((ys[i + 1]! - ys[i]!) / (xs[i + 1]! - xs[i]!));
  const tangents: number[] = [slopes[0]!];
  for (let i = 1; i < n - 1; i += 1) {
    const a = slopes[i - 1]!;
    const b = slopes[i]!;
    // Days are evenly spaced, so the harmonic mean of the two slopes keeps the curve monotone; flat at a turn.
    tangents.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
  }
  tangents.push(slopes[n - 2]!);
  let d = `M${xs[0]!} ${ys[0]!}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = (xs[i + 1]! - xs[i]!) / 3;
    d += `C${xs[i]! + h} ${ys[i]! + tangents[i]! * h} ${xs[i + 1]! - h} ${ys[i + 1]! - tangents[i + 1]! * h} ${xs[i + 1]!} ${ys[i + 1]!}`;
  }
  return d;
}

function dayText(atMs: number): string {
  return new Date(atMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  titleRow: { minHeight: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // Poppins SemiBold 15, 16.9:1 on the card.
  title: { ...typography.moodLabel, color: colors.textPrimary },
  readout: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs },
  // 12 in the secondary ink (7.6:1); the reading and its band in the band's deep colour (4.6:1 or more).
  readoutDate: { ...typography.moodCaption, color: colors.textSecondary },
  readoutValue: typography.moodFigure,
  plot: { height: HEIGHT, overflow: 'hidden' },
  window: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  // The scrub's cursor: a hairline down the whole plot at the day under the finger.
  cursor: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 1.5, backgroundColor: neutral[9] },
  // A dot with a white ring, so it stands off the line under it.
  dot: {
    position: 'absolute',
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 2.5,
    borderColor: light.sheet,
  },
  scrubDot: { left: 0, top: 0 },
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  // 12 in the secondary ink, 7.6:1 on the card.
  axisText: { ...typography.moodCaption, color: colors.textSecondary },
});
