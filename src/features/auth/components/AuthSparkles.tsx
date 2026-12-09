import { useIsFocused } from 'expo-router';
import { memo, useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { burstProgress, useSceneBurst } from '@/features/auth/components/AuthOrbit';
import { light, motion } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** A four-pointed sparkle on the 24 grid: concave sides meeting in four sharp points, as in the reference. */
const SPARKLE = 'M12 0C12.9 7.2 16.8 11.1 24 12C16.8 12.9 12.9 16.8 12 24C11.1 16.8 7.2 12.9 0 12C7.2 11.1 11.1 7.2 12 0Z';
/**
 * Where the sparkles sit, as shares of the stage (their centres), at a few sizes, scattered unevenly the
 * way the reference strews them; most high up and at the sides, none over the title at the foot.
 */
const SPARKLES = [
  { x: 0.08, y: 0.06, size: dp(16) },
  { x: 0.58, y: 0.08, size: dp(22) },
  { x: 0.04, y: 0.28, size: dp(14) },
  { x: 0.95, y: 0.26, size: dp(12) },
  { x: 0.76, y: 0.48, size: dp(18) },
  { x: 0.24, y: 0.56, size: dp(12) },
] as const;
const TWINKLE_MS = 3_200;
const { burst: BURST } = motion.launch;

/**
 * A few flat, solid white four-pointed sparkles over the sign-in stage, behind its 3D objects and the
 * mascot, each breathing slowly in size on its own phase (never in opacity, so it stays solid). One clock drives them all on the UI
 * thread, only while the screen is in front; under reduce motion they stay still. Decorative.
 */
export const AuthSparkles = memo(function AuthSparkles({ appear, stage }: {
  readonly appear: SharedValue<number>;
  readonly stage: { readonly width: number; readonly height: number };
}) {
  const reduceMotion = useReducedMotion();
  const focused = useIsFocused();
  const clock = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion || !focused) return undefined;
    clock.set(withRepeat(withTiming(Math.PI * 2, { duration: TWINKLE_MS, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(clock);
  }, [clock, focused, reduceMotion]);
  // They pop in after the objects, one by one, as the scene's last beat.
  const { burst, total } = useSceneBurst(appear, SPARKLES.length, BURST.sparkleDelayMs);
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={StyleSheet.absoluteFill}>
      {SPARKLES.map((sparkle, index) => (
        <Sparkle
          burst={burst}
          clock={clock}
          index={index}
          total={total}
          key={`${sparkle.x}-${sparkle.y}`}
          phase={(index * 2.4) % (Math.PI * 2)}
          size={sparkle.size}
          x={sparkle.x * stage.width - sparkle.size / 2}
          y={sparkle.y * stage.height - sparkle.size / 2}
        />
      ))}
    </Animated.View>
  );
});

function Sparkle({ burst, clock, index, phase, size, total, x, y }: {
  readonly burst: SharedValue<number>;
  readonly index: number;
  readonly total: number;
  readonly clock: SharedValue<number>;
  readonly phase: number;
  readonly size: number;
  readonly x: number;
  readonly y: number;
}) {
  const style = useAnimatedStyle(() => {
    // Solid white always: only its size breathes, so it never fades into the gradient.
    const breath = (Math.sin(clock.get() + phase) + 1) / 2;
    const pop = burstProgress(burst.get(), total, index, BURST.sparkleDelayMs, BURST.sparkleMs);
    return { opacity: pop > 0 ? 1 : 0, transform: [{ scale: Math.max(0, pop) * (0.82 + breath * 0.18) }, { rotate: `${(1 - pop) * 90}deg` }] };
  });
  return (
    <Animated.View style={[styles.sparkle, { left: x, top: y, width: size, height: size }, style]}>
      <Svg height={size} viewBox="0 0 24 24" width={size}>
        <Path d={SPARKLE} fill={light.authSparkle} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sparkle: { position: 'absolute' },
});
