import { memo, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';

import { dp } from '@/theme/density';
import { light, motion } from '@/theme/tokens';

const WIN = motion.arena.win;
const COUNT = 28;
const WIDE = dp(7);
const LONG = dp(12);
const SWAY = dp(14);

type Piece = {
  /** Where it falls from, as a share of the stage's width. */
  readonly x: number;
  /** When it lets go, as a share of the stagger. */
  readonly delay: number;
  readonly colour: string;
  readonly spin: number;
  readonly flips: number;
  readonly phase: number;
  readonly round: boolean;
};

/**
 * The pieces, fixed so every win throws the same well-spread fall: an even spread across the width nudged off
 * the grid, colours dealt in turn from the stage's celebration set, alternate pieces round (a dot) and long
 * (a ribbon), each with its own spin, flutter and sway phase. Built once, from a fixed sequence, never random.
 */
const PIECES: readonly Piece[] = Array.from({ length: COUNT }, (_, index) => {
  const colours = light.arenaStage.confetti;
  const step = (index * 7) % COUNT;
  return {
    x: (step + 0.5) / COUNT + (index % 3 === 0 ? 0.012 : -0.008),
    delay: ((index * 11) % COUNT) / COUNT,
    colour: colours[index % colours.length]!,
    spin: (index % 2 === 0 ? 1 : -1) * (240 + (index % 5) * 70),
    flips: 2 + (index % 3),
    phase: (index % 7) / 7,
    round: index % 4 === 1,
  };
});

/** One piece falling the stage's height on its own clock: sways, spins and flutters (a scale), fading at the foot. */
function Bit({ height, piece, width }: { readonly height: number; readonly piece: Piece; readonly width: number }) {
  const fall = useSharedValue(0);
  useEffect(() => {
    fall.set(withDelay(
      Math.round(piece.delay * WIN.confettiStaggerMs),
      withTiming(1, { duration: WIN.confettiMs, easing: Easing.in(Easing.quad) }),
    ));
  }, [fall, piece.delay]);
  const left = piece.x * width;
  const travel = height + LONG * 3;
  const style = useAnimatedStyle(() => {
    const p = fall.get();
    const sway = Math.sin((p * 3 + piece.phase) * Math.PI * 2) * SWAY;
    return {
      opacity: p <= 0 ? 0 : p < 0.85 ? 1 : (1 - p) / 0.15,
      transform: [
        { translateX: left + sway },
        { translateY: -LONG * 2 + p * travel },
        { rotate: `${piece.spin * p}deg` },
        { scaleY: Math.cos(p * Math.PI * piece.flips) },
      ],
    };
  });
  return (
    <Animated.View
      style={[piece.round ? styles.dot : styles.ribbon, { backgroundColor: piece.colour }, style]}
    />
  );
}

/**
 * Confetti falling over the whole stage once, for a win: small flat dots and ribbons in the stage's
 * celebration colours, let go across a short stagger so it rains rather than drops in one sheet. Measured
 * before it starts (it needs the stage's size), on the UI thread (transforms and opacity only), never
 * looped. Nothing under reduce motion. Decorative and untouchable.
 */
export const Confetti = memo(function Confetti() {
  const reduceMotion = useReducedMotion();
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  if (reduceMotion) return null;
  return (
    <View
      onLayout={(event) => {
        if (box) return;
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) setBox({ width: Math.round(width), height: Math.round(height) });
      }}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {box ? PIECES.map((piece, index) => (
        <Bit height={box.height} key={index} piece={piece} width={box.width} />
      )) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  ribbon: { position: 'absolute', top: 0, left: 0, width: WIDE, height: LONG, borderRadius: dp(2) },
  dot: { position: 'absolute', top: 0, left: 0, width: WIDE + dp(1), height: WIDE + dp(1), borderRadius: WIDE },
});
