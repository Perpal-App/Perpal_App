import { useIsFocused } from 'expo-router';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { dp } from '@/theme/density';
import { light, motion } from '@/theme/tokens';

const stage = light.arenaStage;
/** Where the light comes from, as a share of the stage's height: on the face-off, a little under centre. */
export const STAGE_FOCUS = 0.52;
const RAYS = 12;
/** A few gold and white sparks, unevenly placed off the axis (share of width, share of height, size in dp). */
const SPARKS = [
  { x: 0.12, y: 0.2, size: dp(10), gold: true },
  { x: 0.88, y: 0.28, size: dp(7), gold: false },
  { x: 0.18, y: 0.82, size: dp(6), gold: false },
  { x: 0.84, y: 0.76, size: dp(11), gold: true },
] as const;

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

/** A four-point spark centred on (x, y), its sides curved in. */
function spark(x: number, y: number, size: number) {
  const s = size / 2;
  return `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;
}

/**
 * The full-screen Arena stage: a violet radial light, white rays turning slowly round the face-off, and a few
 * gold sparks. The rays are one static drawing rotated on the UI thread (and cached as a texture), so the
 * motion costs a transform a frame. Decorative and hidden from screen readers; fills its parent.
 */
export function ArenaStage({ children }: { readonly children: ReactNode }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [box, setBox] = useState({ width: 0, height: 0 });
  const turn = useLoop(motion.arena.raysTurnMs);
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
          <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} width={width}>
            {SPARKS.map((item) => (
              <Path d={spark(item.x * width, item.y * height, item.size)} fill={item.gold ? stage.spark : stage.ray}
                key={`${item.x}`} opacity={item.gold ? 1 : 0.7} />
            ))}
          </Svg>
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
  ring: { position: 'absolute', top: 0, left: 0, borderWidth: dp(2), borderColor: stage.ray },
});
