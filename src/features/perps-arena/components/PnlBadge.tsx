import { useIsFocused } from 'expo-router';
import { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, ZoomIn, ZoomOut, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat,
  withSequence, withTiming,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { RollingText } from '@/components/motion/RollingText';
import { dp } from '@/theme/density';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

import { pnlCents, signedPnl } from '../markSeries';
import { MOOD_ICON, pnlMood } from '../pnlMood';

const EMOJI = dp(28);
const LIP = dp(3);
const MOOD = motion.arena.mood;
const POP_IN = ZoomIn.springify().duration(MOOD.popIn.duration).dampingRatio(MOOD.popIn.dampingRatio);
const POP_OUT = ZoomOut.duration(MOOD.outMs).easing(Easing.in(Easing.quad));
const LOOP = { duration: MOOD.loopMs, easing: Easing.inOut(Easing.sin) } as const;
/** Each mood's loop travel, scaled once here: a worklet cannot call `dp`. */
const BOUNCE = dp(3);
const SHIVER = dp(1.6);
const DROOP = dp(1.5);

/**
 * Your live PnL as a small badge on the chart: a 3D emoji whose mood follows the figure (thrilled on a big
 * gain, happy, flat, worried, sad on a big loss; `pnlMood`) beside the figure to the cent, rolling as it
 * changes. A solid key on its lip in the state's colour: green up (white 4.70:1), red down (white 5.02:1), grey
 * flat (14.8:1); the sign is printed, so colour never carries it alone.
 *
 * Motion, on the UI thread: a new mood's emoji springs in over the old one, and the badge bumps once; while
 * a mood holds its emoji keeps one small loop in character, only while the screen is in front. Under reduce
 * motion the emoji simply changes.
 */
export const PnlBadge = memo(function PnlBadge({ pnl }: { readonly pnl: string }) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const mood = pnlMood(pnl);
  const cents = pnlCents(pnl);
  const text = signedPnl(pnl);
  const tone = cents > 0n ? light.button.green : cents < 0n ? light.button.red : light.button.grey;

  const bump = useSharedValue(0);
  const shown = useRef(mood);
  useEffect(() => {
    if (shown.current === mood) return;
    shown.current = mood;
    if (reduceMotion) return;
    bump.set(withSequence(
      withTiming(1, { duration: MOOD.bumpMs, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: MOOD.bumpMs * 2, easing: Easing.inOut(Easing.quad) }),
    ));
  }, [bump, mood, reduceMotion]);
  const bumpStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 + bump.get() * 0.08 }] }));

  const loop = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion || mood === 'neutral') return;
    loop.set(withRepeat(withTiming(1, LOOP), -1, true));
    return () => { cancelAnimation(loop); loop.set(0); };
  }, [focused, loop, mood, reduceMotion]);
  const moodStyle = useAnimatedStyle(() => {
    const t = loop.get();
    if (mood === 'thrilled') return { transform: [{ translateY: -BOUNCE * t }, { scale: 1 + 0.06 * t }] };
    if (mood === 'happy') return { transform: [{ rotate: `${(t - 0.5) * 14}deg` }] };
    if (mood === 'worried') return { transform: [{ translateX: (t - 0.5) * SHIVER }, { rotate: `${(t - 0.5) * 6}deg` }] };
    if (mood === 'sad') return { transform: [{ translateY: DROOP * t }, { rotate: `${-5 * t}deg` }] };
    return { transform: [] };
  });

  return (
    <Animated.View accessibilityLabel={`Your PnL, ${text}`} accessible style={bumpStyle}>
      <View style={[styles.lip, { backgroundColor: tone.lip }]}>
        <View style={[styles.face, { backgroundColor: tone.face }]}>
          <View style={styles.emoji}>
            {/* The entrance owns this view's transform, so the mood's loop goes on the view inside it. */}
            <Animated.View entering={POP_IN} exiting={POP_OUT} key={mood} style={StyleSheet.absoluteFill}>
              <Animated.View style={moodStyle}>
                <Icon3D grounded name={MOOD_ICON[mood]} size={EMOJI} />
              </Animated.View>
            </Animated.View>
          </View>
          <RollingText style={cents > 0n ? styles.up : cents < 0n ? styles.down : styles.flat} text={text} />
        </View>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  lip: { paddingBottom: LIP, borderRadius: radii.pill, borderCurve: 'continuous' },
  face: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingVertical: dp(2),
    paddingLeft: dp(3), paddingRight: spacing.sm, borderRadius: radii.pill, borderCurve: 'continuous',
  },
  emoji: { width: EMOJI, height: EMOJI },
  up: { ...typography.tileFigure, color: light.button.green.label },
  down: { ...typography.tileFigure, color: light.button.red.label },
  flat: { ...typography.tileFigure, color: light.button.grey.label },
});
