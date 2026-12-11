import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { RollingText } from '@/components/motion/RollingText';
import { cleanAmountEntry } from '@/features/portfolio/components/cardForm/amountEntry';
import { colors, light, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const CARET_WIDTH = dp(2);
const BLINK_MS = 530;
/** The smallest the figure shrinks to, as a share of its size (32 → about 14): small enough that the longest entry allowed (12 whole digits and 9 decimals) still fits beside the token chip. */
const MIN_SCALE = 0.45;
const FIT = { duration: 140, easing: Easing.out(Easing.cubic) } as const;

/**
 * An amount being typed, drawn as rolling digits: each digit typed rolls up into place and a deleted
 * one fades out, the way iOS Wallet and Cash App draw an amount. The native input still does the
 * work (keyboard, paste, accessibility) but is not drawn, and the figure and a blinking caret are
 * drawn in its place.
 *
 * Long amounts shrink to fit instead of running under the token chip: the figure is drawn at full
 * size and scaled down (transform only, on the UI thread) to the width it has, to a floor of 45%,
 * the way Apple Pay and Cash App shrink a long amount. Input is cleaned as it arrives
 * (`cleanAmountEntry`), so the field only ever holds a valid figure within the token's decimals.
 */
export function RollingAmountInput({
  accessibilityLabel,
  decimals,
  editable,
  onChange,
  value,
}: {
  readonly accessibilityLabel: string;
  /** The token's decimals, so the fraction stops where the token does; null while unknown. */
  readonly decimals: number | null;
  readonly editable: boolean;
  readonly onChange: (value: string) => void;
  readonly value: string;
}) {
  const [focused, setFocused] = useState(false);
  const reduceMotion = useReducedMotion();
  const blink = useSharedValue(1);

  useEffect(() => {
    if (!focused || reduceMotion) {
      cancelAnimation(blink);
      blink.set(1);
      return;
    }
    blink.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: BLINK_MS }),
          withTiming(0, { duration: 120, easing: Easing.linear }),
          withTiming(0, { duration: BLINK_MS - 120 }),
          withTiming(1, { duration: 120, easing: Easing.linear }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(blink);
  }, [blink, focused, reduceMotion]);
  // Typing restarts the blink solid, as a system caret does.
  useEffect(() => {
    if (focused) blink.set(1);
  }, [blink, focused, value]);

  const caretStyle = useAnimatedStyle(() => ({ opacity: blink.get() }));

  // Fit: the room the field gives, and the figure's natural width, both measured, never estimated.
  const room = useSharedValue(0);
  const natural = useSharedValue(0);
  const fit = useSharedValue(1);
  useAnimatedReaction(
    () => [room.get(), natural.get()] as const,
    ([available, width]) => {
      const target = width === 0 || available === 0 ? 1 : Math.max(MIN_SCALE, Math.min(1, available / width));
      fit.set(reduceMotion ? target : withTiming(target, FIT));
    },
    [reduceMotion],
  );
  const measureRoom = useCallback((event: LayoutChangeEvent) => {
    room.set(event.nativeEvent.layout.width);
  }, [room]);
  const measureFigure = useCallback((event: LayoutChangeEvent) => {
    natural.set(event.nativeEvent.layout.width);
  }, [natural]);
  const fitStyle = useAnimatedStyle(() => ({ transform: [{ scale: fit.get() }] }));
  const empty = value.length === 0;

  return (
    <View style={styles.box}>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        caretHidden
        contextMenuHidden={false}
        editable={editable}
        inputMode="decimal"
        maxLength={20}
        onBlur={() => setFocused(false)}
        onChangeText={(next) => {
          const clean = cleanAmountEntry(next, value, decimals);
          if (clean !== value) onChange(clean);
        }}
        onFocus={() => setFocused(true)}
        selectionColor={light.selection}
        style={[styles.text, styles.native]}
        value={value}
      />
      <View onLayout={measureRoom} pointerEvents="none" style={styles.overlay}>
        <Animated.View onLayout={measureFigure} style={[styles.figure, fitStyle]}>
          <RollingText
            anchor="left"
            style={[styles.text, empty && styles.placeholder]}
            text={empty ? '0' : value}
          />
          {focused ? <Animated.View style={[styles.caret, caretStyle]} /> : null}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, minWidth: 0, justifyContent: 'center' },
  // 13.51:1 on the field; the placeholder 4.81:1.
  text: {
    ...typography.amountEntry,
    padding: 0,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  // Invisible but live: it still takes focus, typing, paste, and screen-reader focus. Opacity rather
  // than a transparent text colour, which Android's EditText can still draw faintly under the figure.
  native: { opacity: 0 },
  placeholder: { color: colors.textMuted },
  overlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  // Its natural width (it never shrinks in layout), scaled from its left edge to fit.
  figure: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    transformOrigin: 'left center',
  },
  caret: {
    width: CARET_WIDTH,
    height: typography.amountEntry.fontSize,
    marginLeft: dp(2),
    borderRadius: CARET_WIDTH / 2,
    backgroundColor: light.caret,
  },
});
