import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { LineIcon } from '@/assets/svg/line/LineIcon';
import { Loader } from '@/components/feedback/Loader';
import { RollingText } from '@/components/motion/RollingText';
import { dp, textCap } from '@/theme/density';
import { light, motion, spacing, typography } from '@/theme/tokens';

const TIMER = dp(16);
const SLOT_IN = FadeIn.duration(motion.valueFadeMs);
const SLOT_OUT = FadeOut.duration(motion.arena.avatarOutMs);

/**
 * The slot after a button's label (`ChunkyButton`'s `trailing`), one fixed size whatever it shows, so the label
 * never shifts: wide enough for the stopwatch and the widest count ("88s"). Ready, it shows the stopwatch and
 * the seconds, which roll digit by digit as they change (`RollingText`, the swap card's figures); otherwise a
 * loader. The two cross-fade on the UI thread (opacity only), each laid over the other, so the change is smooth
 * and the layout still. `ink` is the button's label colour (white on solid faces).
 */
export function ButtonCountdown({ ink = light.textOnSolid, ready, seconds }: {
  readonly ink?: string;
  readonly ready: boolean;
  readonly seconds: number;
}) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.slot}>
      {/* The widest count, invisible: it sizes the slot, so a 9 and a 10 take the same room. */}
      <View style={styles.timer}>
        <View style={styles.icon} />
        <Text maxFontSizeMultiplier={textCap(1.15)} style={[styles.seconds, styles.hidden]}>88s</Text>
      </View>
      {ready ? (
        <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="timer" style={[styles.layer, styles.timer]}>
          <LineIcon color={ink} name="timer" size={TIMER} />
          <View style={styles.count}>
            <RollingText anchor="right" style={[styles.seconds, { color: ink }]} text={`${seconds}s`} />
          </View>
        </Animated.View>
      ) : (
        <Animated.View entering={SLOT_IN} exiting={SLOT_OUT} key="loader" style={[styles.layer, styles.loader]}>
          <Loader color={ink} />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { flexShrink: 0 },
  layer: { ...StyleSheet.absoluteFill },
  timer: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  icon: { width: TIMER, height: TIMER },
  count: { flex: 1, alignItems: 'flex-end' },
  seconds: { ...typography.buttonCompact, color: light.textOnSolid, fontVariant: ['tabular-nums'] },
  hidden: { opacity: 0 },
  loader: { alignItems: 'center', justifyContent: 'center' },
});
