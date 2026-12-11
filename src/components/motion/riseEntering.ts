import { Easing, withDelay, withTiming } from 'react-native-reanimated';
import { motion } from '@/theme/tokens';

/**
 * A view rising into place as it mounts: a fade while it travels up `motion.rise.offsetY`, over
 * `motion.rise.duration`, after `delayMs`. A layout entering animation, so it starts natively on the
 * frame the view mounts, with no React effect to wait for (an effect-started rise holds the view hidden
 * until the first render finishes, which reads as a stall on a heavy screen). Transform and opacity only.
 */
export function riseEntering(delayMs = 0) {
  return () => {
    'worklet';
    const timing = { duration: motion.rise.duration, easing: Easing.out(Easing.cubic) };
    return {
      initialValues: { opacity: 0, transform: [{ translateY: motion.rise.offsetY }] },
      animations: {
        opacity: withDelay(delayMs, withTiming(1, timing)),
        transform: [{ translateY: withDelay(delayMs, withTiming(0, timing)) }],
      },
    };
  };
}
