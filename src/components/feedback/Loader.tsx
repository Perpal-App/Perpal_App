import { useEffect } from 'react';
import {
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { colors } from '@/theme/tokens';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const SIZES = { small: 20, large: 36 } as const;

/**
 * Material's indeterminate circular indicator, driven by one clock.
 *
 * Each cycle the arc's head races ahead while the tail holds (the arc stretches), then the tail
 * catches up while the head holds (it shrinks), so it breathes rather than merely spins. Both
 * edges ease in and out, and their rounded caps make the stretch read as soft.
 *
 * Everything (head, tail, and the ring's own turn) is derived from a single linear value, so the
 * parts cannot drift out of sync. The loop is four cycles long: in that time the tail travels
 * 4 × 0.75 = 3 full turns and the ring turns 3 times, so the end of the loop lands exactly on its
 * start and the repeat has no seam.
 */
const CYCLE_MS = 1333; // Material's arc cycle.
const CYCLES = 4;
const TRAVEL = 0.75; // Turns each edge advances per cycle.
const MIN_ARC = 0.03; // The arc never shrinks to nothing.
const RING_TURNS = 3; // Ring rotations per loop: one turn every ~1.78 s.
/** Reduced motion: a still quarter arc, so the control still reads as busy. */
const STILL_ARC = 0.25;

type LoaderProps = {
  accessibilityLabel?: string;
  color?: ColorValue;
  /** Grows to fill the available area and centres itself. */
  fill?: boolean;
  size?: 'small' | 'large' | number;
  style?: StyleProp<ViewStyle>;
};

function easeInOutCubic(x: number) {
  'worklet';
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Spinner for work the user just asked for, shown inside the control that asked for it: a button
 * that is submitting, a text action that is sending a code.
 *
 * Not for screens. A screen waiting on data uses `Skeleton`/`SkeletonText` placeholders in the
 * shape of the content that is coming. Identical on both platforms; animates on the UI thread.
 */
export function Loader({
  accessibilityLabel = 'Loading',
  color = colors.accent,
  fill = false,
  size = 'small',
  style,
}: LoaderProps) {
  const reduceMotion = useReducedMotion();
  const clock = useSharedValue(0);
  const diameter = typeof size === 'number' ? size : SIZES[size];
  const stroke = Math.max(2, Math.round(diameter * 0.12 * 2) / 2);
  const radius = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  useEffect(() => {
    clock.set(0);
    if (reduceMotion) return;
    clock.set(
      withRepeat(
        withTiming(CYCLES, { duration: CYCLE_MS * CYCLES, easing: Easing.linear }),
        -1,
      ),
    );
  }, [clock, reduceMotion]);

  const arcProps = useAnimatedProps(() => {
    if (reduceMotion) {
      return {
        strokeDasharray: [STILL_ARC * circumference, circumference],
        strokeDashoffset: 0,
      };
    }
    const s = clock.get();
    const cycle = Math.min(Math.floor(s), CYCLES - 1);
    const p = s - cycle;
    const stretch = p < 0.5 ? easeInOutCubic(p * 2) : 1;
    const shrink = p < 0.5 ? 0 : easeInOutCubic((p - 0.5) * 2);
    const tail = cycle * TRAVEL + TRAVEL * shrink;
    const length = MIN_ARC + TRAVEL * (stretch - shrink);
    return {
      strokeDasharray: [length * circumference, circumference],
      // Dash offset moves the arc's start forward along the ring.
      strokeDashoffset: -(tail % 1) * circumference,
    };
  });

  const ringStyle = useAnimatedStyle(() => ({
    // Start at twelve o'clock, then turn with the same clock as the arc.
    transform: [{ rotate: `${-90 + (clock.get() / CYCLES) * RING_TURNS * 360}deg` }],
  }));

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion="polite"
      accessibilityRole="progressbar"
      style={[styles.base, fill && styles.fill, style]}
    >
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[{ width: diameter, height: diameter }, ringStyle]}
      >
        <Svg height={diameter} width={diameter}>
          <AnimatedCircle
            animatedProps={arcProps}
            cx={diameter / 2}
            cy={diameter / 2}
            fill="none"
            r={radius}
            stroke={color}
            strokeLinecap="round"
            strokeWidth={stroke}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {
    flexGrow: 1,
    width: '100%',
  },
});
