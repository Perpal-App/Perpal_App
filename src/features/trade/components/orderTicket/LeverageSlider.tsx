import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { colors, interfaceType, light, motion, radii, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The track's height; the white thumb rides inside it, `TRACK - THUMB` / 2 from its edges. */
const TRACK = dp(22);
const THUMB = dp(16);
const RAIL_TOUCH = 44;
const DOT = dp(4);
/** Step marks along the track, as shares of it: the ends and the quarters. */
const DOTS = [0, 0.25, 0.5, 0.75, 1] as const;
const { leverage: heat } = light;
/** How much the thumb grows under a finger, so the grab is felt before anything moves. */
const HELD_GROWTH = 0.18;
const SETTLE = motion.leverageSlider.settle;

// Settled against the card's scroll view: a horizontal intent claims the touch quickly, a vertical one
// fails it, so the body still scrolls when a swipe happens to start on the rail.
const PAN_ACTIVATE_X = 4;
const PAN_FAIL_Y = 12;
const TAP_MAX_DISTANCE = 12;
const TAP_MAX_DURATION = 600;

/**
 * An integer slider for leverage, from `min` to `max`.
 *
 * Controlled: the steppers beside the figure move it too, so the thumb has to follow a value it did not
 * set. A drag owns the thumb while it lasts — the finger is the source of truth then — and every other
 * change springs it to the step.
 *
 * The thumb tracks the finger continuously and snaps to a whole step on release, and each step crossed
 * fires one selection tick on iOS. That pairing is what makes a stepped slider feel like it has detents
 * without the thumb stuttering from one to the next.
 *
 * Only transform runs per frame, on the UI thread. The JS side hears about a step at most once per step,
 * and during a drag only through `onScrub`: the value is committed with `onChange` once, when the finger
 * lifts, so a drag across twenty steps is twenty light previews and one change rather than twenty.
 *
 * A pill track the white thumb rides inside, filled left to right up to the thumb. The fill is a risk
 * meter, green at low leverage, warming through amber to red at the top: three gradient layers cross-faded
 * by opacity, so the colour change is as cheap as the movement. Faint step dots mark the quarters.
 */
export function LeverageSlider({
  max,
  min,
  onChange,
  onScrub,
  value,
}: {
  readonly max: number;
  readonly min: number;
  /** A settled choice: a tap on the rail, an accessibility step, or the step a drag ended on. */
  readonly onChange: (next: number) => void;
  /** Each step a drag passes through, while it lasts. */
  readonly onScrub: (next: number) => void;
  readonly value: number;
}) {
  const reduceMotion = useReducedMotion();
  const span = Math.max(max - min, 1);
  const travel = useSharedValue(0);
  const progress = useSharedValue((value - min) / span);
  const dragging = useSharedValue(false);
  const reported = useSharedValue(value);
  const held = useSharedValue(0);

  const latest = useRef({ onChange, onScrub });
  useEffect(() => { latest.current = { onChange, onScrub }; }, [onChange, onScrub]);
  /** A step crossed: a tick, and a preview while dragging or a change otherwise. */
  const dispatch = useCallback((next: number, scrubbing: boolean) => {
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    if (scrubbing) latest.current.onScrub(next);
    else latest.current.onChange(next);
  }, []);
  /** The finger has lifted: the step it ended on is the choice. */
  const commit = useCallback((next: number) => latest.current.onChange(next), []);

  // Follows a value set from outside. Skipped mid-drag, where the value arriving is the one the finger
  // just produced and the thumb is already there.
  useEffect(() => {
    reported.set(value);
    if (dragging.value) return;
    const target = (value - min) / span;
    progress.set(reduceMotion ? target : withSpring(target, SETTLE));
  }, [dragging, min, progress, reduceMotion, reported, span, value]);

  const gesture = useMemo(() => {
    const fractionAt = (x: number) => {
      'worklet';
      if (travel.value <= 0) return progress.value;
      return Math.min(Math.max((x - TRACK / 2) / travel.value, 0), 1);
    };
    const report = (fraction: number) => {
      'worklet';
      const step = Math.min(Math.max(Math.round(fraction * span) + min, min), max);
      if (step !== reported.value) {
        reported.set(step);
        runOnJS(dispatch)(step, dragging.value);
      }
      return step;
    };
    const settle = (step: number) => {
      'worklet';
      const target = (step - min) / span;
      progress.set(reduceMotion ? target : withSpring(target, SETTLE));
    };

    const pan = Gesture.Pan()
      .activeOffsetX([-PAN_ACTIVATE_X, PAN_ACTIVATE_X])
      .failOffsetY([-PAN_FAIL_Y, PAN_FAIL_Y])
      .onBegin(() => held.set(withSpring(1, SETTLE)))
      .onStart((event) => {
        dragging.set(true);
        progress.set(fractionAt(event.x));
        report(progress.value);
      })
      .onUpdate((event) => {
        progress.set(fractionAt(event.x));
        report(progress.value);
      })
      .onFinalize(() => {
        held.set(withSpring(0, SETTLE));
        if (!dragging.value) return;
        settle(reported.value);
        dragging.set(false);
        runOnJS(commit)(reported.value);
      });

    const tap = Gesture.Tap()
      .maxDistance(TAP_MAX_DISTANCE)
      .maxDuration(TAP_MAX_DURATION)
      .onEnd((event, success) => {
        if (!success) return;
        settle(report(fractionAt(event.x)));
      });

    return Gesture.Race(pan, tap);
  }, [commit, dispatch, dragging, held, max, min, progress, reduceMotion, reported, span, travel]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -(1 - progress.value) * travel.value }],
  }));
  // Inside the track: its centre runs from `TRACK / 2` to `width - TRACK / 2`, so `travel` is the width
  // less one track height, and the fill (full width, slid left) always ends just past the thumb.
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: progress.value * travel.value + (TRACK - THUMB) / 2 },
      { scale: 1 + held.value * HELD_GROWTH },
    ],
  }));
  const boostStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.15, 0.5], [0, 1], Extrapolation.CLAMP),
  }));
  const hotStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.55, 0.9], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    <View style={styles.root}>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          accessibilityLabel="Leverage"
          accessibilityRole="adjustable"
          accessibilityValue={{ max, min, now: value, text: `${value}×` }}
          onAccessibilityAction={(event) => {
            const next = value + (event.nativeEvent.actionName === 'increment' ? 1 : -1);
            if (next >= min && next <= max) onChange(next);
          }}
          style={styles.rail}
        >
          <View onLayout={(event) => travel.set(Math.max(event.nativeEvent.layout.width - TRACK, 0))} style={styles.track}>
            <Animated.View style={[styles.fill, fillStyle]}>
              <LinearGradient colors={heat.cool} end={{ x: 1, y: 0.5 }} start={{ x: 0, y: 0.5 }} style={StyleSheet.absoluteFill} />
              <Animated.View style={[StyleSheet.absoluteFill, boostStyle]}>
                <LinearGradient colors={heat.boost} end={{ x: 1, y: 0.5 }} start={{ x: 0, y: 0.5 }} style={StyleSheet.absoluteFill} />
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, hotStyle]}>
                <LinearGradient colors={heat.hot} end={{ x: 1, y: 0.5 }} start={{ x: 0, y: 0.5 }} style={StyleSheet.absoluteFill} />
              </Animated.View>
            </Animated.View>
            <View pointerEvents="none" style={styles.dots}>
              {DOTS.map((share) => <View key={share} style={[styles.dot, { left: `${share * 100}%` }]} />)}
            </View>
            <Animated.View style={[styles.thumb, thumbStyle]} />
          </View>
        </View>
      </GestureDetector>
      {/* The range, under its own ends. Hidden from the screen reader, which already hears the bounds in
          the adjustable's value. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.bounds}>
        <Text style={styles.bound}>{`${min}×`}</Text>
        <Text style={styles.bound}>{`${max}×`}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.xxs },
  rail: { minHeight: RAIL_TOUCH, justifyContent: 'center' },
  // A round pill one step deeper than the field, clipping the fill to its ends.
  track: {
    height: TRACK,
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: heat.track,
  },
  // Clipped to its own round ends, so the end that rides with the thumb is round like the track's, and
  // sits concentric with the thumb.
  fill: { position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: radii.pill, borderCurve: 'continuous' },
  // Laid over the thumb's whole run, so a dot sits exactly where the thumb centres at that share.
  dots: { position: 'absolute', top: 0, bottom: 0, left: TRACK / 2, right: TRACK / 2 },
  dot: {
    position: 'absolute',
    top: (TRACK - DOT) / 2,
    width: DOT,
    height: DOT,
    marginLeft: -DOT / 2,
    borderRadius: DOT / 2,
    backgroundColor: heat.dot,
  },
  // A white knob with a soft drop, so it reads as something to grab.
  thumb: {
    position: 'absolute',
    left: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
    boxShadow: [{ offsetX: 0, offsetY: 1, blurRadius: 3, color: light.shadowNear }],
  },
  bounds: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing.xxs },
  bound: { ...interfaceType.figureCaption, color: colors.textMuted },
});
