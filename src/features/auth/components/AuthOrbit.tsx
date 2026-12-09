import { useIsFocused } from 'expo-router';
import { memo, useEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { motion, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

type Depth = 'near' | 'mid' | 'far';

/**
 * The scene round the sign-in mascot, built the way the reference builds its floating cards: three planes
 * of depth, each object tilted at its own angle.
 * - Near: the largest, sharp, tilted most; they lead the scene (the Trading Account and the pump).
 * - Mid: medium, sharp, gently tilted (the flame, the dump, the bell, the clock).
 * - Far: small, out of focus and faded, scattered in the gaps (the bolt, the dollar, the swap), so the
 *   sharp ones read as close and the scene as deep.
 * Placed at shares of the stage (their centres), irregularly; none over the mascot or the title.
 */
const OBJECTS: readonly {
  readonly icon: Icon3DName; readonly x: number; readonly y: number; readonly size: number;
  readonly tilt: number; readonly depth: Depth;
}[] = [
  { icon: 'bolt', x: 0.44, y: 0.06, size: dp(38), tilt: 16, depth: 'far' },
  { icon: 'dollar', x: 0.68, y: 0.27, size: dp(34), tilt: -14, depth: 'far' },
  { icon: 'swap', x: 0.3, y: 0.28, size: dp(36), tilt: 20, depth: 'far' },
  { icon: 'fire', x: 0.2, y: 0.12, size: dp(60), tilt: -9, depth: 'mid' },
  { icon: 'dump', x: 0.88, y: 0.44, size: dp(62), tilt: 11, depth: 'mid' },
  { icon: 'bell', x: 0.1, y: 0.7, size: dp(56), tilt: -15, depth: 'mid' },
  { icon: 'clock', x: 0.9, y: 0.7, size: dp(54), tilt: 9, depth: 'mid' },
  { icon: 'tradingAccount', x: 0.8, y: 0.14, size: dp(88), tilt: 13, depth: 'near' },
  { icon: 'pump', x: 0.14, y: 0.42, size: dp(84), tilt: -11, depth: 'near' },
];
/** Per plane: how far each drifts and sways (nearer moves more, as parallax does), its blur, its light. */
const PLANE: Readonly<Record<Depth, { readonly drift: number; readonly sway: number; readonly blur: number; readonly opacity: number }>> = {
  near: { drift: dp(6), sway: 2.5, blur: 0, opacity: 1 },
  mid: { drift: dp(4), sway: 2, blur: 0, opacity: 1 },
  far: { drift: dp(2), sway: 1, blur: 1.3, opacity: 0.6 },
};
/** Clear space kept between every object and the stage's edges, so none is ever cut. */
const EDGE = spacing.sm;
const FLOAT_MS = 7_000;
const { burst: BURST } = motion.launch;
/** The pop's curve: out past its place and back, the Duolingo bounce. A worklet, so it runs per frame on the UI thread. */
const POP = Easing.out(Easing.back(BURST.overshoot));
/** Where the burst starts: the mascot's middle, as shares of the stage. */
const ORIGIN = { x: 0.5, y: 0.62 } as const;

/**
 * The burst's clock for a scene: 0 until the mascot is in, then 0 → 1 over every item's pop end to end.
 * Started on the UI thread the frame the mascot's entrance passes halfway, so the scene answers the
 * mascot rather than arriving on its own beat. Under reduce motion it is simply 1.
 */
export function useSceneBurst(appear: SharedValue<number>, items: number, delayMs = 0) {
  const reduceMotion = useReducedMotion();
  const total = delayMs + BURST.itemMs + BURST.staggerMs * Math.max(items - 1, 0);
  const burst = useSharedValue(reduceMotion ? 1 : 0);
  useAnimatedReaction(
    () => appear.get() >= 0.5,
    (ready, before) => {
      if (reduceMotion || !ready || before === true || burst.get() > 0) return;
      burst.set(withTiming(1, { duration: total, easing: Easing.linear }));
    },
    [reduceMotion, total],
  );
  return { burst, total };
}

/** One item's place in a burst: 0 before its turn, 1 once it has landed, past 1 on its overshoot. */
export function burstProgress(burst: number, total: number, index: number, delayMs: number, itemMs: number): number {
  'worklet';
  const local = (burst * total - delayMs - index * BURST.staggerMs) / itemMs;
  return local <= 0 ? 0 : local >= 1 ? 1 : POP(local);
}

/**
 * The app's 3D objects as a scene of depth round the sign-in mascot: tilted, at three sizes, the far ones
 * blurred and faded, each drifting and swaying gently on its own phase, the near ones most. Placed from the
 * stage's measured box and kept inside it (less `EDGE`, clear of the cloud at the foot), so none is ever
 * cropped; drawn behind the mascot, so it and its launch handoff stay where they are.
 *
 * Its entrance is a burst, the way Phantom and Duolingo bring a scene in: once the mascot is half in, the
 * objects pop out of it one after another, front plane first, each flying to its place small and turned
 * back, overshooting and settling on a back ease. Transforms and opacity only, on the UI thread, only while
 * the screen is in front; under reduce motion everything is simply in place. The blur is drawn once per far
 * object, never per frame.
 */
export const AuthOrbit = memo(function AuthOrbit({ appear, bottomInset, stage }: {
  readonly appear: SharedValue<number>;
  /** Room kept free at the stage's foot (the cloud's rise). */
  readonly bottomInset: number;
  readonly stage: { readonly width: number; readonly height: number };
}) {
  const reduceMotion = useReducedMotion();
  const focused = useIsFocused();
  const clock = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion || !focused) return undefined;
    clock.set(withRepeat(withTiming(Math.PI * 2, { duration: FLOAT_MS, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(clock);
  }, [clock, focused, reduceMotion]);
  // The near ones first, then the middle, then the far: the burst reads from the front of the scene back.
  const order = ['near', 'mid', 'far'] as const;
  const turn = new Map(OBJECTS.map((object) => object.icon)
    .sort((a, b) => order.indexOf(depthOf(a)) - order.indexOf(depthOf(b)))
    .map((icon, index) => [icon, index]));
  const { burst, total } = useSceneBurst(appear, OBJECTS.length);
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={StyleSheet.absoluteFill}>
      {OBJECTS.map((object, index) => {
        const plane = PLANE[object.depth];
        // A tilted square's corners reach further out than its sides: keep room for them too.
        const reach = object.size * 0.6 + plane.drift;
        const x = clamp(object.x * stage.width, EDGE + reach, stage.width - EDGE - reach) - object.size / 2;
        const y = clamp(object.y * stage.height, EDGE + reach, stage.height - bottomInset - reach) - object.size / 2;
        return (
          <Float
            burst={burst}
            clock={clock}
            from={{ x: ORIGIN.x * stage.width - (x + object.size / 2), y: ORIGIN.y * stage.height - (y + object.size / 2) }}
            key={object.icon}
            order={turn.get(object.icon) ?? index}
            phase={(index * Math.PI * 2) / OBJECTS.length}
            plane={plane}
            tilt={object.tilt}
            total={total}
            x={x}
            y={y}
          >
            <Icon3D {...(plane.blur > 0 ? { blur: plane.blur } : null)} name={object.icon} size={object.size} />
          </Float>
        );
      })}
    </Animated.View>
  );
});

function depthOf(icon: Icon3DName): Depth {
  return OBJECTS.find((object) => object.icon === icon)?.depth ?? 'mid';
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * One object: it pops out of the mascot on its turn (from the mascot's middle, small, turned back from its
 * tilt, flying out on the back ease past its place and settling), then drifts and sways in place.
 */
function Float({ burst, children, clock, from, order, phase, plane, tilt, total, x, y }: {
  readonly burst: SharedValue<number>;
  readonly children: ReactNode;
  readonly clock: SharedValue<number>;
  /** The burst's start, relative to the object's resting centre. */
  readonly from: { readonly x: number; readonly y: number };
  readonly order: number;
  readonly phase: number;
  readonly plane: (typeof PLANE)[Depth];
  readonly tilt: number;
  readonly total: number;
  readonly x: number;
  readonly y: number;
}) {
  const style = useAnimatedStyle(() => {
    const t = clock.get() + phase;
    const p = burstProgress(burst.get(), total, order, 0, BURST.itemMs);
    const out = 1 - p;
    return {
      opacity: Math.min(1, p * 3) * plane.opacity,
      transform: [
        { translateX: from.x * out },
        { translateY: from.y * out + Math.sin(t) * plane.drift * Math.min(p, 1) },
        { rotate: `${tilt - 40 * out + Math.cos(t) * plane.sway}deg` },
        { scale: Math.max(0, 0.2 + 0.8 * p) },
      ],
    };
  });
  return <Animated.View style={[styles.object, { left: x, top: y }, style]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  object: { position: 'absolute' },
});
