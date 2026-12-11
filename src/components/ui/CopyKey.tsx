import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { LineIcon } from '@/assets/svg/line/LineIcon';
import { PressableScale } from '@/components/ui/PressableScale';
import { showAppToast } from '@/storage/appToast';
import { colors, light, motion } from '@/theme/tokens';
import { dp } from '@/theme/density';

const SLOT = dp(28);
const GLYPH = dp(18);
const { copied } = motion;

/**
 * A copy key that answers with its own icon: on a copy, the copy mark shrinks away as a green tick pops in
 * past its size and settles (with a light tap of haptics), holds a moment, then the copy mark fades back.
 * Both marks are always drawn, stacked; one shared value crosses them, on the UI thread, transform and
 * opacity only. Under reduce motion the tick simply shows and then hides. The toast still says it.
 */
export function CopyKey({ hint, label, value }: { readonly hint: string; readonly label: string; readonly value: string }) {
  const reduceMotion = useReducedMotion();
  const done = useSharedValue(0);
  const copy = () => {
    void Clipboard.setStringAsync(value)
      .then(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        done.set(reduceMotion
          ? withSequence(withTiming(1, { duration: 0 }), withDelay(copied.holdMs, withTiming(0, { duration: 0 })))
          : withSequence(withSpring(1, copied.pop), withDelay(copied.holdMs, withTiming(0, { duration: copied.backMs }))));
        showAppToast({ outcome: 'success', message: 'Address copied.' });
      })
      .catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t copy.' }));
  };
  const copyStyle = useAnimatedStyle(() => {
    const p = Math.min(Math.max(done.get(), 0), 1);
    return { opacity: 1 - p, transform: [{ scale: 1 - p * 0.5 }] };
  });
  const tickStyle = useAnimatedStyle(() => {
    const p = done.get();
    return { opacity: Math.min(Math.max(p, 0), 1), transform: [{ scale: 0.4 + p * 0.6 }, { rotate: `${(1 - p) * -30}deg` }] };
  });
  return (
    <PressableScale
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={10}
      onPress={copy}
      pressedScale={0.88}
      style={styles.slot}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View style={copyStyle}>
          <LineIcon color={colors.textSecondary} name="copy" size={GLYPH} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, tickStyle]}>
          {/* The gain green, 4.9:1 on the page; the toast says it in words. */}
          <LineIcon color={light.filterTone.green.ink} name="check" size={GLYPH} />
        </Animated.View>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  slot: { width: SLOT, height: SLOT, alignItems: 'center', justifyContent: 'center' },
});
