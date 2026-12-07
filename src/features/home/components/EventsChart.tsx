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
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import {
  changeText, dayText, dayTimeText, EVENT_BADGE_SIZE, EVENT_BADGE_STEP, placeEventBadges, priceText, type PastEvent,
} from '@/features/home/components/eventsMath';
import type { GoalHistoryPoint } from '@/integrations/market-data/goalHistoryProtocol';
import { colors, fonts, light, motion, neutral, spacing, typography } from '@/theme/tokens';

const HEIGHT = 176;
/** The band at the top where the event badges sit, above the plot. */
const BADGES = 28;
const PAD_Y = 10;
const STROKE = 2.5;
const DOT = 12;
/** A scrubbed point within this of a release names it in the readout. */
const NEAR_MS = 12 * 3_600_000;
const DRAW = { duration: motion.mood.chartDrawMs, easing: Easing.out(Easing.cubic) } as const;

/**
 * Bitcoin over the last 30 days with the releases that landed in it, read the way a phone's stock chart
 * reads, on the same build as the Fear & Greed chart.
 *
 * - One smooth line in the brand violet, fitted to the window's range so its shape shows, today's dot at
 *   its end. Each past release is pinned on it: a dashed drop from a numbered violet badge at the top to the
 *   line at that hour. The numbers are the timeline's, so a badge and its row read as one.
 * - Touch and drag to read any moment: a cursor and a dot snap to each sample, and the title row shows the
 *   date, the price, the move since the window began, and the release when one landed within 12 hours.
 *   Each new sample ticks a light haptic; horizontal drags only, so the list still scrolls.
 * - It draws in left to right, badges and all, as it appears (a clipping window sliding open over a still
 *   line: transforms on the UI thread), and today's dot pops as the line reaches it. Still under reduce
 *   motion. Memoised and drawn from plain arrays, so the screen's own updates never redraw it.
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
  const pins = useMemo(() => buildPins(events, series, values, xAt), [events, series, values, xAt]);
  const badges = useMemo(() => placeEventBadges(pins.map((pin) => pin.x), width), [pins, width]);
  const extraBadgeHeight = (badges.rows - 1) * EVENT_BADGE_STEP;
  const plotTop = BADGES + extraBadgeHeight;
  const plotHeight = HEIGHT + extraBadgeHeight;
  const yAt = useMemo(() => (value: number) => plotTop + PAD_Y +
    (1 - (value - domain.low) / Math.max(1e-9, domain.high - domain.low)) * (HEIGHT - BADGES - PAD_Y * 2), [domain, plotTop]);
  const xs = useMemo(() => series.map((point) => xAt(point.atMs)), [series, xAt]);
  const ys = useMemo(() => values.map(yAt), [values, yAt]);
  const path = useMemo(() => smoothPath(xs, ys), [xs, ys]);
  const markers = useMemo(() => pins.flatMap((pin, index) => {
    const badge = badges.points[index];
    return badge === undefined ? [] : [{ ...pin, badge, lineY: yAt(pin.value) }];
  }), [badges, pins, yAt]);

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
  const pickedChange = picked === null ? null : changeText(first, picked);
  const pickedEvent = picked === null ? null
    : events.find((event) => Math.abs(event.scheduledAtMs - picked.atMs) <= NEAR_MS) ?? null;
  const total = changeText(first, last);

  return (
    <View style={styles.root}>
      <View style={styles.titleRow}>
        <View style={styles.titleCopy}>
          <Text style={styles.title}>{picked === null ? 'Bitcoin, 30 days' : dayTimeText(picked.atMs)}</Text>
          <Text numberOfLines={1} style={styles.sub}>
            {picked === null ? (events.length === 0 ? ' ' : `${events.length} releases pinned`) : pickedEvent === null ? ' ' : `${pickedEvent.number}. ${pickedEvent.event}`}
          </Text>
        </View>
        <View style={styles.figures}>
          <Text style={styles.price}>{priceText(picked ?? last)}</Text>
          <Text style={[styles.change, (pickedChange ?? total).bps < 0 ? styles.down : styles.up]}>
            {`${(pickedChange ?? total).bps < 0 ? '▼' : '▲'} ${(pickedChange ?? total).text}`}
          </Text>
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
          style={[styles.plot, { height: plotHeight }]}
        >
          {width === 0 ? null : (
            <>
              <Svg height={plotHeight} style={StyleSheet.absoluteFill} width={width}>
                {[0.25, 0.5, 0.75].map((share) => {
                  const y = plotTop + PAD_Y + share * (HEIGHT - BADGES - PAD_Y * 2);
                  return <Line key={share} stroke={light.chartGrid} strokeDasharray="2 6" strokeLinecap="round" strokeWidth={1.5} x1={0} x2={width} y1={y} y2={y} />;
                })}
              </Svg>
              <Animated.View style={[styles.window, windowStyle]}>
                <Animated.View style={[styles.window, contentStyle]}>
                  <Svg height={plotHeight} width={width}>
                    {markers.map((pin) => (
                      <Line key={`drop:${pin.number}`} stroke={light.timeline.done} strokeDasharray="2 4" strokeLinecap="round" strokeOpacity={0.5} strokeWidth={1.5} x1={pin.badge.x} x2={pin.x} y1={pin.badge.row * EVENT_BADGE_STEP + EVENT_BADGE_SIZE / 2} y2={pin.lineY} />
                    ))}
                    <Path d={path} fill="none" stroke={light.timeline.done} strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE} />
                    {markers.map((pin) => (
                      <Circle cx={pin.x} cy={pin.lineY} fill={light.sheet} key={`dot:${pin.number}`} r={3.5} stroke={light.timeline.done} strokeWidth={2} />
                    ))}
                    {markers.map((pin) => (
                      <Badge key={`badge:${pin.number}`} number={pin.number} x={pin.badge.x} y={pin.badge.row * EVENT_BADGE_STEP} />
                    ))}
                  </Svg>
                </Animated.View>
              </Animated.View>
              <Animated.View pointerEvents="none" style={[styles.cursor, { top: plotTop }, cursorStyle]} />
              <Animated.View pointerEvents="none" style={[styles.dot, { left: xs[xs.length - 1]! - DOT / 2, top: ys[ys.length - 1]! - DOT / 2 }, endDotStyle]} />
              <Animated.View pointerEvents="none" style={[styles.dot, styles.scrubDot, scrubDotStyle]} />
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
});

/** A release's numbered badge at the top of the plot. */
function Badge({ number, x, y }: { readonly number: number; readonly x: number; readonly y: number }) {
  return (
    <>
      <Circle cx={x} cy={y + EVENT_BADGE_SIZE / 2} fill={light.timeline.done} r={EVENT_BADGE_SIZE / 2} />
      <SvgText
        fill={light.timeline.onDone}
        fontFamily={fonts.bold}
        fontSize={typography.timelineBadge.fontSize}
        textAnchor="middle"
        x={x}
        y={y + EVENT_BADGE_SIZE / 2 + 4}
      >
        {String(number)}
      </SvgText>
    </>
  );
}

/** Find the chart anchor at each release's timestamp. */
function buildPins(
  events: readonly PastEvent[],
  series: readonly GoalHistoryPoint[],
  values: readonly number[],
  xAt: (atMs: number) => number,
) {
  return [...events].sort((a, b) => a.number - b.number).flatMap((event) => {
    const value = valueAt(series, values, event.scheduledAtMs);
    return value === null ? [] : [{ number: event.number, x: xAt(event.scheduledAtMs), value }];
  });
}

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
  titleCopy: { flex: 1, minWidth: 0, gap: 2 },
  // Poppins SemiBold 15, 16.9:1 on the card; the line under it in the secondary ink, 7.9:1.
  title: { ...typography.moodLabel, color: colors.textPrimary },
  sub: { ...typography.moodCaption, color: colors.textSecondary },
  figures: { alignItems: 'flex-end', gap: 2 },
  price: { ...typography.tilePrice, color: colors.textPrimary },
  // Gain 7.1:1, loss 7.6:1 on white, with ▲ / ▼.
  change: typography.tileChip,
  up: { color: light.tileGain },
  down: { color: light.tileLoss },
  plot: { overflow: 'hidden' },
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
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  axisText: { ...typography.moodCaption, color: colors.textSecondary },
});
