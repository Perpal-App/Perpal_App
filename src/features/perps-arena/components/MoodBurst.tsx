import { memo, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { dp } from '@/theme/density';
import { motion } from '@/theme/tokens';

import { MOOD_ICON, pnlMood, type PnlMood } from '../pnlMood';

const BURST = motion.arena.moodBurst;
const SIZE = dp(88);
const RISE = dp(28);

/**
 * One big emoji's life on its own clock: it pops in past full size and settles (the first 20%), rises
 * while it holds, and fades out over the last 18%, tipping a little as it goes. Transform and opacity only.
 */
function Pop({ mood }: { readonly mood: PnlMood }) {
  const clock = useSharedValue(0);
  useEffect(() => {
    // A frame late, so its first draw is done while it is still invisible.
    clock.set(withDelay(16, withTiming(1, { duration: BURST.ms, easing: Easing.linear })));
  }, [clock]);
  const style = useAnimatedStyle(() => {
    const p = clock.get();
    const grow = p < 0.12 ? 0.4 + (p / 0.12) * 0.8 : p < 0.2 ? 1.2 - ((p - 0.12) / 0.08) * 0.2 : 1;
    const rise = p < 0.2 ? 0 : ((p - 0.2) / 0.8) * RISE;
    return {
      opacity: p <= 0 ? 0 : p < 0.08 ? p / 0.08 : p < 0.82 ? 1 : Math.max(0, (1 - p) / 0.18),
      transform: [{ translateY: -rise }, { scale: grow }, { rotate: `${p < 0.82 ? 0 : (p - 0.82) * 40}deg` }],
    };
  });
  return (
    <Animated.View style={style}>
      <Icon3D name={MOOD_ICON[mood]} size={SIZE} />
    </Animated.View>
  );
}

/**
 * Your mood as a big 3D emoji over the chart, for a moment: each time your PnL's mood changes (`pnlMood`;
 * the flat face never bursts), the new face pops up large in the middle of the plot and floats away, and the
 * badge keeps it small at the corner. At most one every `gapMs`. Nothing under reduce motion. Decorative and
 * untouchable; the badge carries the figure for screen readers.
 */
export const MoodBurst = memo(function MoodBurst({ pnl }: { readonly pnl: string }) {
  const reduceMotion = useReducedMotion();
  const mood = pnlMood(pnl);
  const [burst, setBurst] = useState<{ key: number; mood: PnlMood } | null>(null);
  const last = useRef<{ mood: PnlMood; at: number }>({ mood, at: 0 });
  useEffect(() => {
    if (mood === last.current.mood) return;
    const now = Date.now();
    const quiet = now - last.current.at < BURST.gapMs;
    last.current = { mood, at: quiet ? last.current.at : now };
    if (quiet || reduceMotion || mood === 'neutral') return;
    setBurst((current) => ({ key: (current?.key ?? 0) + 1, mood }));
  }, [mood, reduceMotion]);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.fill}>
      {burst ? <Pop key={burst.key} mood={burst.mood} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
