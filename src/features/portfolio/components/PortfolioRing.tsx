import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { FitText } from '@/components/ui/FitText';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import type { BreakdownSlice } from '@/features/portfolio/components/portfolioBreakdown';
import { colors, light, motion, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const RING = dp(232);
const STROKE = dp(22);
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** The space between neighbouring arcs along the ring, past their round ends. */
const SLICE_GAP = dp(10);
/** The centre's text keeps inside the ring's hole. */
const CENTRE_WIDTH = RING - STROKE * 2 - spacing.lg * 2;
const USD_DECIMALS = 6;
const MASK = '••••';
/** An arc not in focus while another is: faded back so the chosen one leads. */
const DIMMED = 0.22;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * 0 to 1 as the ring opens, on the analysis spring (a soft overshoot); instant under reduce motion. Held
 * at 0 until `open`, so the arcs grow only once the screen has landed.
 */
export function useRingProgress(open: boolean): SharedValue<number> {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    if (!open) return;
    progress.set(reduceMotion ? 1 : withSpring(1, motion.analysis.open));
  }, [open, progress, reduceMotion]);
  return progress;
}

/**
 * Where the balance is held, as a thick ring of round-ended arcs (one per holding) on a faint track, the
 * total in the middle. Choosing a holding (`focus`) fades the other arcs back and puts that holding's
 * name, value and share in the middle instead; the total returns when it is let go. Dash props and
 * opacity on the UI thread. `hidden` masks every figure but the shares.
 */
export function PortfolioRing({ focus, hidden, progress, slices, total }: {
  readonly focus: number | null;
  readonly hidden: boolean;
  readonly progress: SharedValue<number>;
  readonly slices: readonly BreakdownSlice[];
  readonly total: bigint;
}) {
  const reduceMotion = useReducedMotion();
  const focused = useSharedValue(focus ?? -1);
  const dim = useSharedValue(focus === null ? 0 : 1);
  useEffect(() => {
    focused.set(focus ?? focused.get());
    const to = focus === null ? 0 : 1;
    dim.set(reduceMotion ? to : withTiming(to, { duration: motion.valueFadeMs, easing: Easing.out(Easing.cubic) }));
  }, [dim, focus, focused, reduceMotion]);
  let start = 0;
  const arcs = slices.map((slice) => {
    const length = (CIRCUMFERENCE * slice.shareBps) / 10_000;
    const arc = { slice, start, length };
    start += length;
    return arc;
  });
  const centreStyle = useAnimatedStyle(() => ({
    opacity: Math.min(progress.get() * 1.6, 1),
    transform: [{ scale: 0.86 + 0.14 * Math.min(progress.get(), 1.05) }],
  }));
  const chosen = focus === null ? null : slices[focus] ?? null;
  const value = (units: bigint) => (hidden ? MASK : compactUsd(units));
  const spoken = chosen === null
    ? `Total ${hidden ? 'hidden' : formatDetailedUsd(amountFromBaseUnits(total, USD_DECIMALS))}`
    : `${chosen.label}, ${hidden ? 'hidden' : formatDetailedUsd(amountFromBaseUnits(chosen.usdBaseUnits, USD_DECIMALS))}, ${shareText(chosen.shareBps)}`;
  return (
    <View accessibilityLabel={spoken} accessibilityLiveRegion="polite" accessible style={styles.ring}>
      <Svg height={RING} width={RING}>
        <Circle cx={RING / 2} cy={RING / 2} fill="none" r={RADIUS} stroke={light.analysisTrack} strokeWidth={STROKE} />
        {/* From twelve o'clock, clockwise; each arc inset in its share, so the gaps sit between them. */}
        <G origin={`${RING / 2}, ${RING / 2}`} rotation={-90}>
          {arcs.map(({ slice, start: from, length }, index) => (
            <Arc
              color={slice.color}
              dim={dim}
              focused={focused}
              index={index}
              key={slice.id}
              length={length}
              progress={progress}
              single={arcs.length === 1}
              start={from}
            />
          ))}
        </G>
      </Svg>
      <Animated.View pointerEvents="none" style={[styles.centre, centreStyle]}>
        <FitText containerStyle={styles.centreLine} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.centreLabel}>
          {chosen === null ? 'Total' : chosen.label}
        </FitText>
        <FitText containerStyle={styles.centreLine} maxFontSizeMultiplier={textCap(1.1)} minScale={0.6} style={styles.total}>
          {value(chosen === null ? total : chosen.usdBaseUnits)}
        </FitText>
        {chosen === null ? null : (
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.centreShare, { color: colors.textSecondary }]}>
            {shareText(chosen.shareBps)}
          </Text>
        )}
      </Animated.View>
    </View>
  );
}

/** One arc: a round-ended dash of the ring, inset by the gap, growing with `progress`, faded when not in focus. */
function Arc({ color, dim, focused, index, length, progress, single, start }: {
  readonly color: string;
  readonly dim: SharedValue<number>;
  readonly focused: SharedValue<number>;
  readonly index: number;
  readonly length: number;
  readonly progress: SharedValue<number>;
  readonly single: boolean;
  readonly start: number;
}) {
  // A lone holding fills the ring; otherwise each arc gives up a stroke and a gap so its round ends clear
  // its neighbours. A sliver too small for that is drawn as one round dot at its place.
  const inset = single ? 0 : STROKE + SLICE_GAP;
  const visible = single ? length : Math.max(length - inset, 0.01);
  const offset = single ? 0 : Math.min(inset / 2, length / 2);
  const props = useAnimatedProps(() => {
    const amount = Math.max(progress.get(), 0);
    const away = focused.get() === index ? 0 : dim.get();
    return {
      strokeDasharray: [visible * amount, CIRCUMFERENCE],
      strokeDashoffset: -(start + offset) * Math.min(amount, 1),
      strokeOpacity: Math.min(amount * 3, 1) * (1 - (1 - DIMMED) * away),
    };
  });
  return (
    <AnimatedCircle
      animatedProps={props}
      cx={RING / 2}
      cy={RING / 2}
      fill="none"
      r={RADIUS}
      stroke={color}
      strokeLinecap={single ? 'butt' : 'round'}
      strokeWidth={STROKE}
    />
  );
}

/** The ring's shape while the balances load: the faint track and a placeholder figure. */
export function RingPlaceholder() {
  return (
    <View accessibilityLabel="Loading balance" accessibilityRole="progressbar" style={styles.ring}>
      <Svg height={RING} width={RING}>
        <Circle cx={RING / 2} cy={RING / 2} fill="none" r={RADIUS} stroke={light.analysisTrack} strokeWidth={STROKE} />
      </Svg>
      <View style={styles.centre}>
        <SkeletonText metrics={typography.analysisTotal} width={dp(110)} />
      </View>
    </View>
  );
}

export function shareText(bps: number): string {
  return `${(bps / 100).toFixed(bps < 1_000 ? 1 : 0)}%`;
}

/**
 * The figure for the ring's centre, short enough for its hole: cents under a thousand (`$0.87`,
 * `$532.10`), then `$32.4K`, `$1.2M`. The exact figure is the element's spoken label.
 */
function compactUsd(baseUnits: bigint): string {
  const cents = Number(baseUnits / 10_000n);
  const dollars = cents / 100;
  if (dollars < 1_000) return `$${dollars.toFixed(2)}`;
  const [value, unit] = dollars < 1_000_000 ? [dollars / 1_000, 'K'] : [dollars / 1_000_000, 'M'];
  return `$${value >= 100 ? value.toFixed(0) : value.toFixed(1)}${unit}`;
}

const styles = StyleSheet.create({
  ring: { alignSelf: 'center', width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  centre: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: dp(2) },
  centreLine: { width: CENTRE_WIDTH, alignSelf: 'center' },
  // The figure's name over it in the secondary ink (7.1:1 on the page), the figure Inter Bold 36 (16.9:1).
  centreLabel: { ...typography.bodyCompact, color: colors.textSecondary, textAlign: 'center' },
  total: { ...typography.analysisTotal, color: colors.textPrimary, textAlign: 'center' },
  centreShare: { ...typography.rowFigure, textAlign: 'center' },
});
