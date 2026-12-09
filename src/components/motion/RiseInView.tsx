import { useEffect, useMemo } from 'react';
import type { ViewProps } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { layoutMorph } from '@/components/motion/layoutMorph';
import { motion } from '@/theme/tokens';

type RiseInViewProps = ViewProps & {
  /** Reveal duration, in ms. */
  duration?: number;
  /** Delay before the rise. Ignored under reduced motion. */
  delay?: number;
  /** Distance in px the layer travels upward into place. */
  offsetY?: number;
  /** A screen that already fades in can keep each section readable during its rise. */
  fade?: boolean;
  /** Animate frame changes on a separate host to keep them independent from the entrance. */
  animateLayout?: boolean;
};

/**
 * Slide-and-fade reveal: the layer eases up into its final position as it fades
 * in.
 *
 * Only `opacity` and `transform` are animated, both on the UI thread. The
 * element already occupies its final slot in the layout on the first frame, so
 * the travel is composited and never triggers a layout pass or shifts anything
 * around it.
 *
 * Under reduce motion the element is shown in place immediately and the delay is
 * skipped, so nothing waits on an animation that never plays.
 */
export function RiseInView({
  children,
  duration = motion.rise.duration,
  delay = 0,
  offsetY = motion.rise.offsetY,
  fade = true,
  animateLayout = false,
  style,
  ...rest
}: RiseInViewProps) {
  const reduceMotion = useReducedMotion();
  const layout = useMemo(() => animateLayout && !reduceMotion ? layoutMorph() : undefined, [animateLayout, reduceMotion]);
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      progress.set(1);
      return undefined;
    }

    progress.set(0);
    progress.set(
      withDelay(
        delay,
        withTiming(1, { duration, easing: Easing.inOut(Easing.cubic) }),
      ),
    );
    return () => cancelAnimation(progress);
  }, [delay, duration, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return { opacity: fade ? value : 1, transform: [{ translateY: (1 - value) * offsetY }] };
  });

  const content = (
    <Animated.View {...rest} collapsable={false} style={[style, animatedStyle]}>
      {children}
    </Animated.View>
  );
  return animateLayout ? (
    <Animated.View collapsable={false} {...(layout === undefined ? {} : { layout })}>
      {content}
    </Animated.View>
  ) : content;
}
