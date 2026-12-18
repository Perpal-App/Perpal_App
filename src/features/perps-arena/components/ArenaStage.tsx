import { useIsFocused } from 'expo-router';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { dp } from '@/theme/density';
import { light, motion } from '@/theme/tokens';

const stage = light.arenaStage;
/** Where the light comes from, as a share of the stage's height: on the face-off, a little under centre. */
export const STAGE_FOCUS = 0.52;
const RAYS = 12;
/**
 * The stage's stars: solid white four-point sparks at 90% opacity at their brightest, unevenly sized and placed
 * off the axis so they scatter rather than line up, kept to the edges where the face-off is not (share of width,
 * share of height, size in dp, and each one's own phase of the twinkle).
 */
const STARS = [
  { x: 0.1, y: 0.14, size: dp(14), phase: 0 },
  { x: 0.3, y: 0.08, size: dp(8), phase: 0.55 },
  { x: 0.7, y: 0.1, size: dp(10), phase: 0.25 },
  { x: 0.9, y: 0.22, size: dp(16), phase: 0.75 },
  { x: 0.06, y: 0.5, size: dp(9), phase: 0.4 },
  { x: 0.94, y: 0.56, size: dp(10), phase: 0.1 },
  { x: 0.14, y: 0.86, size: dp(12), phase: 0.85 },
  { x: 0.5, y: 0.92, size: dp(8), phase: 0.3 },
  { x: 0.84, y: 0.84, size: dp(14), phase: 0.6 },
] as const;
/** The brightest a star gets, and the faintest it fades to between twinkles (still clearly visible). */
const STAR_PEAK = 0.9;
const STAR_LOW = 0.35;

/** Repeats `0 → 1` every `ms` while the screen is in front, from `delay`; stays at 0 under reduce motion. */
function useLoop(ms: number, delay = 0) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const value = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion) return;
    value.set(withDelay(delay, withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false)));
    return () => { cancelAnimation(value); value.set(0); };
  }, [delay, focused, ms, reduceMotion, value]);
  return value;
}

/** A four-point spark filling a `size` box, its sides curved in. */
function spark(size: number) {
  const s = size / 2;
  return `M${s} 0Q${s} ${s} ${size} ${s}Q${s} ${s} ${s} ${size}Q${s} ${s} 0 ${s}Q${s} ${s} ${s} 0Z`;
}

/**
 * One star twinkling on the stage's shared clock, on its own phase: it brightens and swells a little, then
 * fades back, transform and opacity only on the UI thread. Still (at its phase's level) under reduce motion.
 */
function Star({ clock, phase, size, x, y }: {
  readonly clock: SharedValue<number>;
  readonly phase: number;
  readonly size: number;
  readonly x: number;
  readonly y: number;
}) {
  const twinkle = useAnimatedStyle(() => {
    const wave = (Math.sin((clock.get() + phase) * Math.PI * 2) + 1) / 2;
    return {
      opacity: STAR_LOW + (STAR_PEAK - STAR_LOW) * wave,
      transform: [{ scale: 0.7 + 0.3 * wave }, { rotate: `${wave * 20}deg` }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.star, { left: x - size / 2, top: y - size / 2 }, twinkle]}>
      <Svg height={size} width={size}><Path d={spark(size)} fill={stage.ray} /></Svg>
    </Animated.View>
  );
}

/**
 * The full-screen Arena stage: a violet radial light, white rays turning slowly round the face-off, and white
 * stars twinkling at its edges. The rays are one static drawing rotated on the UI thread (and cached as a texture), so the
 * motion costs a transform a frame. Decorative and hidden from screen readers; fills its parent.
 */
export function ArenaStage({ children }: { readonly children: ReactNode }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const turn = useLoop(motion.arena.raysTurnMs);
  const twinkle = useLoop(motion.arena.twinkleMs);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 360}deg` }] }));
  const { width, height } = box;
  const cy = height * STAGE_FOCUS;
  const side = Math.ceil(Math.hypot(width, height) * 1.1);
  const half = side / 2;
  const rays = Array.from({ length: RAYS }, (_, index) => {
    const from = ((index * (360 / RAYS) - 5) * Math.PI) / 180;
    const to = ((index * (360 / RAYS) + 5) * Math.PI) / 180;
    return `M${half} ${half}L${half + half * Math.cos(from)} ${half + half * Math.sin(from)}L${half + half * Math.cos(to)} ${half + half * Math.sin(to)}Z`;
  }).join('');
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => {
        const next = { width: Math.round(event.nativeEvent.layout.width), height: Math.round(event.nativeEvent.layout.height) };
        if (next.width !== width || next.height !== height) setBox(next);
      }}
      style={styles.stage}
    >
      {width > 0 && height > 0 ? (
        <>
          <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
            <Defs>
              <RadialGradient cx={width / 2} cy={cy} gradientUnits="userSpaceOnUse" id={`${id}l`} r={Math.max(width, height) * 0.75}>
                <Stop offset={0} stopColor={stage.centre} />
                <Stop offset={0.45} stopColor={stage.mid} />
                <Stop offset={1} stopColor={stage.edge} />
              </RadialGradient>
            </Defs>
            <Rect fill={`url(#${id}l)`} height={height} width={width} />
          </Svg>
          <Animated.View
            pointerEvents="none"
            renderToHardwareTextureAndroid
            shouldRasterizeIOS
            style={[styles.rays, { width: side, height: side, left: width / 2 - half, top: cy - half }, spin]}
          >
            <Svg height={side} width={side}>
              <Defs>
                <RadialGradient cx={half} cy={half} gradientUnits="userSpaceOnUse" id={`${id}r`} r={half}>
                  <Stop offset={0} stopColor={stage.ray} stopOpacity={0.3} />
                  <Stop offset={1} stopColor={stage.ray} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Path d={rays} fill={`url(#${id}r)`} />
            </Svg>
          </Animated.View>
          {STARS.map((item) => (
            <Star clock={twinkle} key={`${item.x}:${item.y}`} phase={item.phase} size={item.size} x={item.x * width} y={item.y * height} />
          ))}
        </>
      ) : null}
      {children}
    </View>
  );
}

/**
 * Two white rings rippling out of the empty seat while an opponent is looked for, the second half a beat
 * behind, each growing and fading on the UI thread. Sized to the seat it surrounds.
 */
export function Radar({ size }: { readonly size: number }) {
  const first = useLoop(motion.arena.radarMs);
  const second = useLoop(motion.arena.radarMs, motion.arena.radarMs / 2);
  // Called inside `useAnimatedStyle`, on the UI thread, so it must itself be a worklet.
  const ring = (value: typeof first) => {
    'worklet';
    return { opacity: 0.7 * (1 - value.get()), transform: [{ scale: 1 + value.get() * 0.9 }] };
  };
  const one = useAnimatedStyle(() => ring(first));
  const two = useAnimatedStyle(() => ring(second));
  const shape = { width: size, height: size, borderRadius: size / 2 };
  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.ring, shape, one]} />
      <Animated.View pointerEvents="none" style={[styles.ring, shape, two]} />
    </>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden', backgroundColor: stage.mid },
  rays: { position: 'absolute' },
  star: { position: 'absolute' },
  ring: { position: 'absolute', top: 0, left: 0, borderWidth: dp(2), borderColor: stage.ray },
});
