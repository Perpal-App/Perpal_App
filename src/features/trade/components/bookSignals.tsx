import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { colors, light, motion } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type TickDirection = 'up' | 'down' | null;

const ARROW = dp(8);
const ROPE_HEIGHT = dp(12);
const KNOB_WIDTH = dp(4);
const KNOB_HEIGHT = dp(20);

/**
 * The colour of the last move: up after a rise, down after a fall. It holds through unchanged ticks
 * (the previous value is kept in state, the React-supported way to compare with the last render).
 */
export function useTickDirection(value: bigint | null): TickDirection {
  const [last, setLast] = useState(value);
  const [direction, setDirection] = useState<TickDirection>(null);
  if (value !== last) {
    if (value !== null && last !== null) setDirection(value > last ? 'up' : 'down');
    setLast(value);
  }
  return direction;
}

/** A small solid triangle for the last move, turned and faded in on the UI thread, in a fixed slot. */
export function MoveArrow({ direction }: { readonly direction: TickDirection }) {
  const reduceMotion = useReducedMotion();
  const turn = useSharedValue(direction === 'down' ? 1 : 0);
  const shown = useSharedValue(direction === null ? 0 : 1);
  useEffect(() => {
    if (direction === null) return;
    const target = direction === 'down' ? 1 : 0;
    turn.set(reduceMotion ? target : withSpring(target, motion.orderBook.glide));
    shown.set(withTiming(1, { duration: motion.chart.fadeInMs }));
  }, [direction, reduceMotion, shown, turn]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ rotate: `${turn.get() * 180}deg` }] }));
  const color = direction === 'down' ? colors.negative : colors.positive;
  return (
    <Animated.View style={[styles.arrow, style]}>
      <Svg height={ARROW} viewBox="0 0 10 10" width={ARROW}>
        <Path d="M5 1.4 9 8.2H1Z" fill={color} stroke={color} strokeLinejoin="round" strokeWidth={1.2} />
      </Svg>
    </Animated.View>
  );
}

/**
 * Bids against asks as a tug of war: the asks fill a round-ended rope, the bids' share pulls across it
 * from the left, and a white knob marks where they meet. The share glides on the book's spring (scale
 * and translate only); with no share yet the rope rests at the middle.
 */
export function BalanceRope({ share }: { readonly share: number | null }) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const target = share ?? 0.5;
  const pull = useSharedValue(target);
  useEffect(() => {
    pull.set(reduceMotion ? target : withSpring(target, motion.orderBook.glide));
  }, [pull, reduceMotion, target]);
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: pull.get() }] }));
  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pull.get() * width - KNOB_WIDTH / 2 }] }));
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={onLayout} style={styles.track}>
      <View style={styles.rope}>
        <Animated.View style={[styles.fill, fillStyle]} />
      </View>
      {width === 0 ? null : <Animated.View style={[styles.knob, knobStyle]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  arrow: { width: ARROW, height: ARROW },
  track: { height: KNOB_HEIGHT, justifyContent: 'center' },
  // Clipped to its round ends, so the scaled fill never shows a squashed corner.
  rope: {
    height: ROPE_HEIGHT,
    overflow: 'hidden',
    borderRadius: ROPE_HEIGHT / 2,
    backgroundColor: light.chart.down,
  },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: light.chart.up, transformOrigin: 'left' },
  knob: {
    position: 'absolute',
    left: 0,
    width: KNOB_WIDTH,
    height: KNOB_HEIGHT,
    borderRadius: KNOB_WIDTH / 2,
    backgroundColor: colors.surface,
  },
});
