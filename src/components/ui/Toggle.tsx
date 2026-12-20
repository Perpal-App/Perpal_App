import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';

import { dp } from '@/theme/density';
import { light, motion } from '@/theme/tokens';

/** UIKit's switch proportions: a 51 × 31 capsule and a 27 thumb, 2 in from its edge. */
const WIDTH = dp(51);
const HEIGHT = dp(31);
const INSET = dp(2);
const THUMB = HEIGHT - INSET * 2;
const TRAVEL = WIDTH - THUMB - INSET * 2;
const STRETCH = THUMB * (motion.toggle.stretch - 1);

/**
 * The app's on/off switch, drawn in-app so it is the same clean iOS switch on both platforms (Android's
 * Material switch was a small track under a large thumb). The thumb slides on a soft spring while the on
 * track fades in over the off one (opacity, never an animated colour), and while `pressed` the thumb
 * stretches toward where it will go, as UIKit's does. Transforms and opacity only, on the UI thread; under
 * reduce motion it changes at once. Visual only: the row around it owns the touch and the switch role.
 */
export function Toggle({ disabled = false, pressed = false, value }: {
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly value: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const on = useSharedValue(value ? 1 : 0);
  const held = useSharedValue(0);
  useEffect(() => {
    on.set(reduceMotion ? (value ? 1 : 0) : withSpring(value ? 1 : 0, motion.toggle.slide));
  }, [on, reduceMotion, value]);
  useEffect(() => {
    held.set(reduceMotion ? 0 : withSpring(pressed && !disabled ? 1 : 0, motion.toggle.press));
  }, [disabled, held, pressed, reduceMotion]);
  const trackOn = useAnimatedStyle(() => ({ opacity: on.get() }));
  // Stretching grows the thumb from its own centre, so it is shifted by half the stretch toward the side it
  // is going to (right when off, left when on): its far edge stays put, as UIKit's does.
  const thumb = useAnimatedStyle(() => {
    const stretch = held.get() * STRETCH;
    const lean = (1 - on.get() * 2) * (stretch / 2);
    return { transform: [{ translateX: on.get() * TRAVEL + lean }, { scaleX: 1 + stretch / THUMB }] };
  });
  return (
    <View style={[styles.track, disabled && styles.disabled]}>
      <Animated.View style={[styles.fill, trackOn]} />
      <Animated.View style={[styles.thumb, thumb]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { width: WIDTH, height: HEIGHT, borderRadius: HEIGHT / 2, backgroundColor: light.toggle.off, flexShrink: 0 },
  fill: { ...StyleSheet.absoluteFill, borderRadius: HEIGHT / 2, backgroundColor: light.toggle.on },
  // A soft, static shadow under the white thumb (the view carrying it only moves, it never changes the shadow).
  thumb: {
    position: 'absolute', top: INSET, left: INSET, width: THUMB, height: THUMB, borderRadius: THUMB / 2,
    backgroundColor: light.toggle.thumb,
    shadowColor: light.toggle.shadow, shadowOffset: { width: 0, height: dp(2) }, shadowOpacity: 0.18, shadowRadius: dp(4),
    elevation: 3,
  },
  disabled: { opacity: 0.4 },
});
