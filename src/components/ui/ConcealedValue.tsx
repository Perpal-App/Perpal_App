import {
  StyleSheet,
  View,
  type StyleProp,
  type TextProps,
  type TextStyle,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { useConcealProgress } from '@/components/motion/useConcealProgress';
import { motion } from '@/theme/tokens';
import { textCap } from '@/theme/density';

/**
 * What stands in for a concealed figure.
 *
 * Fixed length, and that is the point: a mask whose width tracked the value would announce the
 * magnitude of the balance it was covering, which is most of what someone hiding it wants back.
 * Four dots rather than the asterisks that were here before — dots read as covered digits, where
 * asterisks read as a footnote — and short enough to sit inside the narrowest figure these screens
 * show without being clipped by the frame that holds the real value's width.
 */
const CONCEALED_MASK = '••••';

type ConcealedValueProps = Omit<TextProps, 'children' | 'selectable' | 'style'> & {
  readonly hidden: boolean;
  readonly selectable?: boolean;
  readonly style?: StyleProp<TextStyle>;
  readonly value: string;
};

/**
 * Masks a figure without changing the measured width or height of its original value.
 *
 * The real value is always mounted and always in flow — that is what fixes the frame's size, so a
 * balance and its mask cannot be different widths and toggling the mask never reflows the card. The
 * mask is absolutely positioned inside that frame, so it costs no layout at all.
 *
 * The two cross-fade rather than swapping on the frame the boolean flips. Both are always rendered
 * now; before, the mask was mounted on demand, which is why the change was instant whatever else was
 * animating around it.
 */
export function ConcealedValue({
  hidden,
  maxFontSizeMultiplier,
  selectable = true,
  style,
  value,
  ...textProps
}: ConcealedValueProps) {
  const conceal = useConcealProgress(hidden);

  const valueStyle = useAnimatedStyle(() => ({
    opacity: 1 - conceal.value,
    transform: [
      { translateY: -conceal.value * motion.conceal.travel },
      { scale: 1 - (1 - motion.conceal.scale) * conceal.value },
    ],
  }));

  const maskedStyle = useAnimatedStyle(() => ({
    opacity: conceal.value,
    transform: [
      { translateY: (1 - conceal.value) * motion.conceal.travel },
      { scale: motion.conceal.scale + (1 - motion.conceal.scale) * conceal.value },
    ],
  }));

  return (
    <View
      accessible={hidden}
      style={styles.frame}
      {...(hidden ? { accessibilityLabel: 'Hidden value' } : {})}
    >
      <Animated.Text
        {...textProps}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        maxFontSizeMultiplier={textCap(maxFontSizeMultiplier)}
        // Selection is released the instant the toggle is tapped rather than when the fade lands: a
        // figure that can still be selected and copied is not concealed, however faint it looks.
        selectable={selectable && !hidden}
        style={[style, valueStyle]}
      >
        {value}
      </Animated.Text>
      <Animated.Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        maxFontSizeMultiplier={textCap(maxFontSizeMultiplier)}
        numberOfLines={1}
        pointerEvents="none"
        style={[style, styles.mask, maskedStyle]}
      >
        {CONCEALED_MASK}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { position: 'relative', minWidth: 0 },
  // `pointerEvents` here as well as on the element, because this layer is now mounted permanently
  // rather than only while concealed. Sitting transparent on top of a revealed, selectable figure, it
  // would otherwise be the thing a long press lands on and selection would quietly stop working.
  mask: { position: 'absolute', inset: 0, pointerEvents: 'none' },
});
