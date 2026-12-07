import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo, useState } from 'react';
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
import Svg, { Circle, Line, Path } from 'react-native-svg';

import {
  changeText, dayText, dayTimeText, priceText, sampleAt, type PastEvent,
} from '@/features/home/components/eventsMath';
import type { GoalHistoryPoint } from '@/integrations/market-data/goalHistoryProtocol';
import { colors, light, motion, neutral, radii, spacing, typography } from '@/theme/tokens';

const HEIGHT = 176;
/** The band at the top where the event badges sit, above the plot. */
const PAD_Y = 10;
const STROKE = 2.5;
const DOT = 12;
/** A scrubbed point within this of a release names it in the readout. */
const NEAR_MS = 12 * 3_600_000;
const DAY_MS = 86_400_000;
/** The scrub card's width. */
const TIP_W = 176;
const DRAW = { duration: motion.mood.chartDrawMs, easing: Easing.out(Easing.cubic) } as const;

/**
 * Bitcoin over the last 30 days with the U.S. releases that landed in it, on the same build as the Fear &
 * Greed chart: one smooth violet line fitted to the window's range, a small ringed dot on the line at each
 * release, and today's dot at its end. The key under it says what the ringed dots are.
 *
 * Touch and drag to read it: a cursor and a dot snap to each sample, and a dark card rides above the
 * cursor with the moment, Bitcoin's price then and how far it had moved over the 24 hours before; on a
 * release (within 12 hours of one) the card names it and shows how far Bitcoin rose or fell across it.
 * Each new sample ticks a light haptic; horizontal drags only, so the list still scrolls. The card's place
 * follows the finger on the UI thread; only its words are React's.
 *
 * It draws in left to right as it appears (a clipping window sliding open over a still line: transforms
 * on the UI thread), and today's dot pops as the line reaches it. Still under reduce motion. Memoised and
 * drawn from plain arrays, so the screen's own updates never redraw it.
 */
export const EventsChart = memo(function EventsChart({ events, series }: {
  readonly events: readonly PastEvent[];
  /** Oldest first, at least two points. */
  readonly series: readonly GoalHistoryPoint[];
}) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const values = useMemo(() => series.map((point) => Number(point.priceUsd)), [series]);
  const domain = useMemo(() => fit(values), [values]);
  const firstMs = series[0]?.atMs ?? 0;
  const lastMs = series[series.length - 1]?.atMs ?? 1;
  const xAt = useMemo(() => (atMs: number) => DOT / 2 + ((atMs - firstMs) / Math.max(1, lastMs - firstMs)) * Math.max(0, width - DOT), [firstMs, lastMs, width]);
  const yAt = useMemo(() => (value: number) => PAD_Y +
    (1 - (value - domain.low) / Math.max(1e-9, domain.high - domain.low)) * (HEIGHT - PAD_Y * 2), [domain]);
  const xs = useMemo(() => series.map((point) => xAt(point.atMs)), [series, xAt]);
  const ys = useMemo(() => values.map(yAt), [values, yAt]);
  const path = useMemo(() => smoothPath(xs, ys), [xs, ys]);
  const markers = useMemo(() => events.flatMap((event) => {
    const value = valueAt(series, values, event.scheduledAtMs);
    return value === null ? [] : [{ key: `${event.scheduledAtMs}:${event.event}`, x: xAt(event.scheduledAtMs), y: yAt(value) }];
  }), [events, series, values, xAt, yAt]);

  const progress = useSharedValue(reduceMotion ? 1 : 0);
  const endDot = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (width === 0) return;
    if (reduceMotion) { progress.set(1); endDot.set(1); return; }
    progress.set(0);
    endDot.set(0);
    progress.set(withTiming(1, DRAW));
    endDot.set(withDelay(motion.mood.chartDotDelayMs, withSpring(1, motion.mood.markerPop)));
  }, [endDot, path, progress, reduceMotion, width]);

  const scrub = useSharedValue(-1);
  const shown = useSharedValue(0);
  const gesture = useMemo(() => {
    const count = xs.length;
    const follow = (x: number) => {
      'worklet';
      if (count < 2) return;
      let index = 0;
      for (let at = 1; at < count; at += 1) if (Math.abs(xs[at]! - x) < Math.abs(xs[index]! - x)) index = at;
      if (index === scrub.get()) return;
      scrub.set(index);
      runOnJS(pick)(index);
    };
    function pick(index: number | null) {
      setActive(index);
      if (index !== null) void Haptics.selectionAsync();
    }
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
  }, [reduceMotion, scrub, shown, xs]);

  const windowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -width * (1 - progress.get()) }] }));
  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateX: width * (1 - progress.get()) }] }));
  const endDotStyle = useAnimatedStyle(() => ({ opacity: endDot.get() * (1 - shown.get()), transform: [{ scale: endDot.get() }] }));
  const cursorStyle = useAnimatedStyle(() => {
    const index = scrub.get();
    return { opacity: index < 0 ? 0 : shown.get(), transform: [{ translateX: index < 0 ? 0 : xs[index] ?? 0 }] };
  });
  // The card above the cursor, kept inside the plot: its left edge follows the finger, clamped.
  const tipStyle = useAnimatedStyle(() => {
    const index = scrub.get();
    const x = (xs[index] ?? 0) - TIP_W / 2;
    return { opacity: index < 0 ? 0 : shown.get(), transform: [{ translateX: Math.min(Math.max(x, 0), Math.max(0, width - TIP_W)) }] };
  });
  const scrubDotStyle = useAnimatedStyle(() => {
    const index = scrub.get();
    return {
      opacity: index < 0 ? 0 : shown.get(),
      transform: [{ translateX: (xs[index] ?? 0) - DOT / 2 }, { translateY: (ys[index] ?? 0) - DOT / 2 }],
    };
  });

  const first = series[0];
  const last = series[series.length - 1];
  if (first === undefined || last === undefined || series.length < 2) return null;
  const picked = active === null ? null : series[active] ?? null;
  const pickedEvent = picked === null ? null
    : events.find((event) => Math.abs(event.scheduledAtMs - picked.atMs) <= NEAR_MS) ?? null;
  // Off a release: how far Bitcoin had moved over the day up to this moment.
  const dayBefore = picked === null ? null : sampleAt(series, picked.atMs - DAY_MS) ?? first;
  const pickedMove = pickedEvent?.move ?? (picked === null || dayBefore === null ? null : { ...changeText(dayBefore, picked), span: 'day' as const });
  const total = changeText(first, last);
  return (
    <View style={styles.root}>
      {/* The window at a glance: where Bitcoin is, and how far it moved over the 30 days. */}
      <View style={styles.titleRow}>
        <Text style={styles.title}>Bitcoin · 30 days</Text>
        <View style={styles.figures}>
          <Text style={styles.price}>{priceText(last)}</Text>
          <Text style={[styles.change, total.bps < 0 ? styles.down : styles.up]}>{`${total.bps < 0 ? '▼' : '▲'} ${total.text}`}</Text>
        </View>
      </View>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityHint="Touch and drag to read each moment and the releases on it"
          accessibilityLabel={`Bitcoin over 30 days, ${priceText(first)} to ${priceText(last)}, ${total.text}, ${events.length} releases`}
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
                  return <Line key={share} stroke={light.chartGrid} strokeDasharray="2 6" strokeLinecap="round" strokeWidth={1.5} x1={0} x2={width} y1={y} y2={y} />;
                })}
              </Svg>
              <Animated.View style={[styles.window, windowStyle]}>
                <Animated.View style={[styles.window, contentStyle]}>
                  <Svg height={HEIGHT} width={width}>
                    <Path d={path} fill="none" stroke={light.timeline.done} strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE} />
                    {markers.map((marker) => (
                      <Circle cx={marker.x} cy={marker.y} fill={light.sheet} key={marker.key} r={4} stroke={light.timeline.done} strokeWidth={2.5} />
                    ))}
                  </Svg>
                </Animated.View>
              </Animated.View>
              <Animated.View pointerEvents="none" style={[styles.cursor, cursorStyle]} />
              <Animated.View pointerEvents="none" style={[styles.dot, { left: xs[xs.length - 1]! - DOT / 2, top: ys[ys.length - 1]! - DOT / 2 }, endDotStyle]} />
              <Animated.View pointerEvents="none" style={[styles.dot, styles.scrubDot, scrubDotStyle]} />
              <Animated.View pointerEvents="none" style={[styles.tip, tipStyle]}>
                {picked === null ? null : (
                  <>
                    <Text style={styles.tipTime}>{dayTimeText(picked.atMs)}</Text>
                    {pickedEvent === null ? null : <Text numberOfLines={2} style={styles.tipEvent}>{pickedEvent.event}</Text>}
                    <Text style={styles.tipPrice}>{`BTC ${priceText(picked)}`}</Text>
                    {pickedMove === null ? null : (
                      <Text style={[styles.tipMove, pickedMove.bps < 0 ? styles.tipDown : styles.tipUp]}>
                        {`${pickedMove.bps < 0 ? '▼ Fell' : '▲ Rose'} ${pickedMove.text.replace(/^[+\u2212]/u, '')} ${
                          pickedEvent === null ? 'over the day' : pickedMove.span === '24h' ? 'in the 24h after' : 'since'}`}
                      </Text>
                    )}
                  </>
                )}
              </Animated.View>
            </>
          )}
        </View>
      </GestureDetector>
      <View style={styles.axis}>
        <Text style={styles.axisText}>{dayText(first.atMs)}</Text>
        {markers.length === 0 ? null : (
          <View style={styles.key}>
            <View style={styles.keyDot} />
            <Text style={styles.axisText}>U.S. release</Text>
          </View>
        )}
        <Text style={styles.axisText}>Today</Text>
      </View>
    </View>
  );
});

/** The line's value at `atMs`, read between the two samples around it. */
function valueAt(series: readonly GoalHistoryPoint[], values: readonly number[], atMs: number): number | null {
  for (let at = 1; at < series.length; at += 1) {
    const a = series[at - 1]!;
    const b = series[at]!;
    if (atMs >= a.atMs && atMs <= b.atMs) {
      const share = (atMs - a.atMs) / Math.max(1, b.atMs - a.atMs);
      return values[at - 1]! + (values[at]! - values[at - 1]!) * share;
    }
  }
  return null;
}

function fit(values: readonly number[]): { readonly low: number; readonly high: number } {
  if (values.length === 0) return { low: 0, high: 1 };
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.08, high * 0.002);
  return { low: low - pad, high: high + pad };
}

/** A monotone cubic through the samples: smooth, never past a sample on either side of a segment. */
function smoothPath(xs: readonly number[], ys: readonly number[]): string {
  const n = xs.length;
  if (n < 2 || xs[n - 1] === xs[0]) return '';
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) slopes.push((ys[i + 1]! - ys[i]!) / Math.max(1e-6, xs[i + 1]! - xs[i]!));
  const tangents: number[] = [slopes[0]!];
  for (let i = 1; i < n - 1; i += 1) {
    const a = slopes[i - 1]!;
    const b = slopes[i]!;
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

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },
  // Poppins SemiBold 15, 16.9:1 on the card.
  title: { ...typography.moodLabel, color: colors.textPrimary },
  figures: { alignItems: 'flex-end', gap: 2 },
  price: { ...typography.tilePrice, color: colors.textPrimary },
  // Gain 7.1:1, loss 7.6:1 on white, with ▲ / ▼.
  change: typography.tileChip,
  up: { color: light.tileGain },
  down: { color: light.tileLoss },
  // A fixed height, so the plot has room before it is measured and never depends on the window.
  plot: { height: HEIGHT, overflow: 'hidden' },
  window: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  cursor: { position: 'absolute', bottom: 0, left: 0, width: 1.5, backgroundColor: neutral[9] },
  dot: {
    position: 'absolute',
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 2.5,
    borderColor: light.sheet,
    backgroundColor: light.timeline.done,
  },
  scrubDot: { left: 0, top: 0 },
  axis: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  // What a ringed dot is: one of them, beside its name.
  key: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + 2 },
  keyDot: { width: 9, height: 9, borderRadius: 4.5, borderWidth: 2.5, borderColor: light.timeline.done, backgroundColor: light.sheet },
  // The scrub card: dark on the white chart so it never blends, the 16 corner, 10 by 12 inside.
  tip: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: TIP_W,
    gap: 2,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: light.pillOn,
  },
  // On the dark card: the time in the muted light ink (8.6:1), the rest white (16.9:1); the move in a light
  // green or red that holds on the dark (10.2:1, 7.4:1), with ▲ / ▼ and Rose / Fell in words.
  tipTime: { ...typography.newsMeta, color: light.tipMuted },
  tipEvent: { ...typography.tileChip, color: light.textOnSolid },
  tipPrice: { ...typography.tileChip, color: light.textOnSolid },
  tipMove: typography.tileChip,
  tipUp: { color: light.tipGain },
  tipDown: { color: light.tipLoss },
  axisText: { ...typography.moodCaption, color: colors.textSecondary },
});
