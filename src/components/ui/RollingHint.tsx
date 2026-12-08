import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { motion, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type Hint = { readonly label: string; readonly icon?: ReactNode };

/**
 * A field's placeholder that turns through suggestions, one hint at a time with its mark where it has one
 * (`₿ Bitcoin`, `Memecoins`), after an optional fixed lead word. Every
 * `motion.hint.holdMs` the hint lifts out and fades (`outMs`), the next rises in from below (`inMs`):
 * transform and opacity on the UI thread, only while the screen is in front. Under reduce motion the first
 * hint simply stays. Decorative: the field's own label is what screen readers hear.
 */
export function RollingHint({ hints, lead, style }: {
  readonly hints: readonly Hint[];
  /** A fixed word before the hint; none by default. */
  readonly lead?: string;
  readonly style: StyleProp<TextStyle>;
}) {
  const reduceMotion = useReducedMotion();
  const [at, setAt] = useState(0);
  const shown = useSharedValue(1);
  const y = useSharedValue(0);
  const step = useCallback(() => setAt((current) => (current + 1) % Math.max(1, hints.length)), [hints.length]);
  useFocusEffect(useCallback(() => {
    if (reduceMotion || hints.length < 2) return undefined;
    // Out: lift and fade on the UI thread; the next hint is swapped in once it is clear.
    const timer = setInterval(() => {
      shown.set(withTiming(0, { duration: motion.hint.outMs, easing: Easing.in(Easing.quad) }, (done) => {
        if (done === true) runOnJS(step)();
      }));
      y.set(withTiming(-motion.hint.travel, { duration: motion.hint.outMs, easing: Easing.in(Easing.quad) }));
    }, motion.hint.holdMs);
    return () => {
      clearInterval(timer);
      cancelAnimation(shown);
      cancelAnimation(y);
      shown.set(1);
      y.set(0);
    };
  }, [hints.length, reduceMotion, shown, step, y]));
  // In: after the new hint is drawn, it rises from below into place.
  useEffect(() => {
    if (at === 0 && shown.get() === 1) return;
    y.set(motion.hint.travel);
    y.set(withTiming(0, { duration: motion.hint.inMs, easing: Easing.out(Easing.cubic) }));
    shown.set(withTiming(1, { duration: motion.hint.inMs, easing: Easing.out(Easing.cubic) }));
  }, [at, shown, y]);
  const hintStyle = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateY: y.get() }] }));
  const hint = hints[at % Math.max(1, hints.length)];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.row}>
      {lead === undefined ? null : <Text numberOfLines={1} style={style}>{lead}</Text>}
      {hint === undefined ? null : (
        <Animated.View style={[styles.hint, hintStyle]}>
          {hint.icon === undefined ? null : <View style={styles.icon}>{hint.icon}</View>}
          <Text numberOfLines={1} style={[style, styles.label]}>{hint.label}</Text>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Clipped, so a hint travelling in or out is cut at the field's line, never drawn past it.
  row: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2), overflow: 'hidden' },
  // Its own content's width (never squeezed to nothing), cut only by the row's clip.
  hint: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2) },
  icon: { width: dp(18), height: dp(18), alignItems: 'center', justifyContent: 'center' },
  label: { flexShrink: 0 },
});
