import { startTransition, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';
import { PressableScale } from '@/components/ui/PressableScale';
import { CHART_RANGES, type ChartMode, type ChartRange } from '@/features/trade/components/chart/chartSeries';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';
import { useIsFocused } from 'expo-router';

const HEIGHT = dp(36);
/** The thumb's raised edge, the depth language of the raised buttons. */
const LIP = dp(3);
const LIVE_DOT = dp(6);

/**
 * The chart's ranges straight on the page, the chosen one on a raised white key that glides to it.
 * `LIVE` carries a small dot that breathes while it streams.
 *
 * The thumb and the label colours run on the UI thread from the tap, before React re-renders, and the
 * range change (which starts a history request) is handed over as a transition, so the glide never
 * waits on the fetch. Segments are equal, measured once; nothing re-lays out while it moves.
 */
export function ChartRangeSelector({
  onSelect,
  selected,
}: {
  readonly onSelect: (range: ChartRange) => void;
  readonly selected: ChartRange;
}) {
  const reduceMotion = useReducedMotion();
  const selectedIndex = Math.max(0, CHART_RANGES.findIndex((range) => range.id === selected));
  const active = useSharedValue(selectedIndex);
  // Starts where the selection is, so the thumb never slides in from the first segment on mount.
  const position = useSharedValue(selectedIndex);
  const [segment, setSegment] = useState(0);
  const glide = (index: number) => {
    active.set(index);
    position.set(reduceMotion ? index : withSpring(index, motion.chart.thumb));
  };
  // Follows the owner when it changes the range itself.
  useEffect(() => {
    if (active.get() !== selectedIndex) glide(selectedIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `glide` only writes shared values.
  }, [selectedIndex]);
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() * segment }] }));

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width / CHART_RANGES.length;
    if (Math.abs(next - segment) > 0.5) setSegment(next);
  };

  return (
    <View accessibilityRole="tablist" onLayout={onLayout} style={styles.row}>
      {segment > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.thumb, { width: segment }, thumbStyle]} />
      ) : null}
      {CHART_RANGES.map((range, index) => (
        <Pressable
          accessibilityLabel={range.id === 'LIVE' ? 'Live chart' : `Show ${range.id}`}
          accessibilityRole="tab"
          accessibilityState={{ selected: range.id === selected }}
          key={range.id}
          onPress={() => {
            if (range.id === selected) return;
            glide(index);
            startTransition(() => onSelect(range.id));
          }}
          style={styles.segment}
        >
          {range.id === 'LIVE' ? <LivePulse reduceMotion={reduceMotion} /> : null}
          <SegmentLabel active={active} index={index} initiallyOn={index === selectedIndex} label={range.id} />
        </Pressable>
      ))}
    </View>
  );
}

/** The label in the muted ink with the chosen ink over it, cross-faded as the thumb arrives. */
function SegmentLabel({
  active,
  index,
  initiallyOn,
  label,
}: {
  readonly active: SharedValue<number>;
  readonly index: number;
  /** Seeded from props, not from `active`: reading a shared value during render is not allowed. */
  readonly initiallyOn: boolean;
  readonly label: string;
}) {
  const on = useSharedValue(initiallyOn ? 1 : 0);
  useAnimatedReaction(
    () => active.get() === index,
    (isOn, wasOn) => {
      if (wasOn !== null && isOn !== wasOn) on.set(withTiming(isOn ? 1 : 0, { duration: motion.chart.fadeInMs }));
    },
  );
  const onStyle = useAnimatedStyle(() => ({ opacity: on.get() }));
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <Animated.Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.label, styles.labelOn, onStyle]}
      >
        {label}
      </Animated.Text>
    </View>
  );
}

/**
 * Line or candles, beside the ranges. It shows the type a tap switches to, as the reference does,
 * in the line icon family (one colour, 1.8 stroke, round caps and joins).
 */
export function ChartModeToggle({
  mode,
  onChange,
}: {
  readonly mode: ChartMode;
  readonly onChange: (mode: ChartMode) => void;
}) {
  const next: ChartMode = mode === 'line' ? 'candle' : 'line';
  return (
    <PressableScale
      accessibilityLabel={next === 'candle' ? 'Show candles' : 'Show line'}
      accessibilityRole="button"
      hitSlop={(layout.minTouchTarget - HEIGHT) / 2}
      onPress={() => startTransition(() => onChange(next))}
      style={styles.toggle}
    >
      <Svg height={dp(20)} viewBox="0 0 24 24" width={dp(20)}>
        {next === 'candle' ? (
          <>
            <Path d="M8 3v4M8 17v4M16 5v3M16 16v3" fill="none" stroke={colors.textSecondary} strokeLinecap="round" strokeWidth={1.8} />
            <Rect fill="none" height={10} rx={1.5} stroke={colors.textSecondary} strokeWidth={1.8} width={5} x={5.5} y={7} />
            <Rect fill="none" height={8} rx={1.5} stroke={colors.textSecondary} strokeWidth={1.8} width={5} x={13.5} y={8} />
          </>
        ) : (
          <Path d="M3 16l5-6 4 4 4-7 5 6" fill="none" stroke={colors.textSecondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} />
        )}
      </Svg>
    </PressableScale>
  );
}

/** The live dot beside `LIVE`: it breathes so the range reads as streaming, while the screen is in front. */
function LivePulse({ reduceMotion }: { readonly reduceMotion: boolean }) {
  const breath = useSharedValue(1);
  const focused = useIsFocused();
  useEffect(() => {
    if (reduceMotion || !focused) return undefined;
    breath.set(withRepeat(withTiming(0.35, { duration: motion.chart.pulseMs / 2, easing: Easing.inOut(Easing.quad) }), -1, true));
    return () => {
      cancelAnimation(breath);
      breath.set(1);
    };
  }, [breath, focused, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: breath.get() }));
  return <Animated.View style={[styles.liveDot, style]} />;
}

const styles = StyleSheet.create({
  row: { flex: 1, height: HEIGHT, flexDirection: 'row' },
  toggle: {
    width: HEIGHT,
    height: HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  // A raised face on its lip (a bottom edge in the lip colour), as `ChunkyButton`'s white tone.
  thumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    borderBottomWidth: LIP,
    borderBottomColor: light.chart.thumbLip,
    backgroundColor: light.chart.thumb,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs + 1,
    paddingBottom: LIP / 2,
  },
  // 6.78:1 on the page; the chosen one 16.93:1 on the white thumb.
  label: { ...typography.label, fontVariant: ['tabular-nums'], color: colors.textSecondary },
  labelOn: { position: 'absolute', left: 0, top: 0, color: colors.textPrimary },
  liveDot: { width: LIVE_DOT, height: LIVE_DOT, borderRadius: LIVE_DOT / 2, backgroundColor: light.chart.up },
});
