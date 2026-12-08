import { memo, useEffect, useRef } from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  Easing,
  FadeOut,
  LayoutAnimationConfig,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated';

import { motion } from '@/theme/tokens';

const { inMs: IN_MS, outMs: OUT_MS, travelShare: TRAVEL_SHARE } = motion.digitRoll;
const IN_EASING = Easing.out(Easing.cubic);

/**
 * A figure that changes character by character, the way iOS rolls a number: only the characters
 * that change move, the rest hold still. An arriving character rolls in (up when the figure grows,
 * down when it shrinks).
 *
 * Nothing but the arriving character animates. The characters that stay are plain views that take
 * their new place at once (digits are tabular, so most never move), and there is no layout spring on
 * them or on the line: springing every character's position each keystroke drew half-moved glyphs on
 * top of each other, which read as smeared, doubled text.
 *
 * `anchor` decides which characters count as "the same":
 * - `right` (the default) keys each character by its place from the end, so a balance going from
 *   9.50 to 10.25 rolls the digits that changed and brings the new one in on the left.
 * - `left` keys from the start, for text being typed: a new digit arrives at the end and nothing
 *   before it moves. A deleted character goes at once, as it does in a text field: fading it out
 *   left it drawn over the character typed next.
 * With `right`, a replaced digit fades out quickly under the one rolling in, which is the roll.
 *
 * Transform and opacity only, on the UI thread. Nothing moves on first paint; under reduce motion
 * the text simply changes. The whole string is one accessible label.
 */
type RollingTextProps = {
  readonly anchor?: 'left' | 'right';
  readonly style: StyleProp<TextStyle>;
  readonly text: string;
};
/**
 * Memoised on what it draws: a live screen re-renders its figures several times a second, and a figure
 * whose text and style did not change has nothing to roll. Its style is usually a fresh array of the
 * same registered styles (`[styles.value, up && styles.up]`), so styles compare item by item.
 */
export const RollingText = memo(RollingTextView, (before: RollingTextProps, after: RollingTextProps) =>
  before.text === after.text && before.anchor === after.anchor && sameStyle(before.style, after.style));

function sameStyle(a: StyleProp<TextStyle>, b: StyleProp<TextStyle>): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((item, index) => sameStyle(item as StyleProp<TextStyle>, b[index] as StyleProp<TextStyle>));
}

function RollingTextView({
  anchor = 'right',
  style,
  text,
}: RollingTextProps) {
  const reduceMotion = useReducedMotion();
  // The last text that was on screen, so an arriving character rolls the way the figure moved.
  const shown = useRef(text);
  const direction = numeric(text) >= numeric(shown.current) ? 1 : -1;
  useEffect(() => {
    shown.current = text;
  }, [text]);
  const flat = StyleSheet.flatten(style);
  const from = Math.round((flat.fontSize ?? 17) * TRAVEL_SHARE) * direction;
  const characters = [...text];

  // Built each render, so a character arriving takes the direction of the change it arrived with.
  const rollIn = () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ translateY: from }] },
      animations: {
        opacity: withTiming(1, { duration: IN_MS, easing: IN_EASING }),
        transform: [{ translateY: withTiming(0, { duration: IN_MS, easing: IN_EASING }) }],
      },
    };
  };

  return (
    <Animated.View accessibilityLabel={text} accessible style={styles.line}>
      <LayoutAnimationConfig skipEntering>
        {characters.map((character, index) => (
          <Animated.View
            key={`${anchor === 'left' ? index : characters.length - 1 - index}-${character}`}
            {...(reduceMotion
              ? null
              : anchor === 'left'
                ? { entering: rollIn }
                : { entering: rollIn, exiting: FadeOut.duration(OUT_MS) })}
          >
            <Text importantForAccessibility="no" style={style}>
              {character === ' ' ? '\u00A0' : character}
            </Text>
          </Animated.View>
        ))}
      </LayoutAnimationConfig>
    </Animated.View>
  );
}

/** The number in a figure, for the roll's direction only. */
function numeric(text: string): number {
  const value = Number.parseFloat(text.replace(/[^\d.-]/gu, ''));
  return Number.isFinite(value) ? value : 0;
}

const styles = StyleSheet.create({
  // Clips a rolling character to the line it is rolling through.
  line: { flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
});
