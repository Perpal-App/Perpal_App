import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';
import { RollingText } from '@/components/motion/RollingText';
import { useConcealProgress } from '@/components/motion/useConcealProgress';
import { light, motion, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** Fixed count, so the mask never hints at the size of the balance it covers. */
const STAR_COUNT = 5;
/** About the figure's cap height (40pt type), so the stars read as the same size as the digits. */
const STAR_SIZE = Math.round(typography.balance.fontSize * 0.62);
const STAR_STROKE = 3.4;
/** The three spokes of a six-pointed asterisk, centred in a 24 box, round-capped. */
const SPOKES = [0, 60, 120].map((degrees) => {
  const radians = (degrees * Math.PI) / 180;
  const reach = 8.5;
  return {
    x1: 12 - Math.sin(radians) * reach,
    y1: 12 - Math.cos(radians) * reach,
    x2: 12 + Math.sin(radians) * reach,
    y2: 12 + Math.cos(radians) * reach,
  };
});

/**
 * The total, and its mask when the eye is closed: a row of big asterisks the size of the digits.
 *
 * The figure is set in a rounded, filled face in flat white (`typography.balanceRounded`) on the card's
 * plain face, and rolls as it changes.
 *
 * Both layers are always mounted. The figure stays in flow and sets the frame's size; the
 * stars sit over it, centred, and the two cross-fade on the eye toggle's shared clock
 * (`useConcealProgress`): the figure lifts a little and fades while the stars settle in from just
 * under their size, and the reverse on reveal. Swapping one component for another on the toggle is
 * what made it jump. Transform and opacity only, on the UI thread; reduced motion snaps.
 */
export function BalanceFigure({ hidden, text }: { readonly hidden: boolean; readonly text: string }) {
  const conceal = useConcealProgress(hidden);
  const valueStyle = useAnimatedStyle(() => ({
    opacity: 1 - conceal.get(),
    transform: [
      { translateY: -conceal.get() * motion.conceal.travel },
      { scale: 1 - (1 - motion.conceal.scale) * conceal.get() },
    ],
  }));
  const maskStyle = useAnimatedStyle(() => ({
    opacity: conceal.get(),
    transform: [
      { translateY: (1 - conceal.get()) * motion.conceal.travel },
      { scale: motion.conceal.scale + (1 - motion.conceal.scale) * conceal.get() },
    ],
  }));

  return (
    <View
      accessibilityLabel={hidden ? 'Balance hidden' : text}
      accessibilityLiveRegion="polite"
      accessible
      style={styles.frame}
    >
      <Animated.View importantForAccessibility="no-hide-descendants" style={valueStyle}>
        <RollingText style={styles.total} text={text} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.mask, maskStyle]}>
        {Array.from({ length: STAR_COUNT }, (_, index) => <Star key={index} />)}
      </Animated.View>
    </View>
  );
}

function Star() {
  return (
    <Svg height={STAR_SIZE} viewBox="0 0 24 24" width={STAR_SIZE}>
      {SPOKES.map((spoke, index) => (
        <Line
          key={index}
          stroke={light.textOnSolid}
          strokeLinecap="round"
          strokeWidth={STAR_STROKE}
          {...spoke}
        />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  // Holds the figure's line height, so the card never changes size between figure and stars.
  frame: { minHeight: typography.balanceRounded.lineHeight, justifyContent: 'center', alignItems: 'center' },
  // Flat white on the card's plain face: no glow, no outline, nothing behind it to hold against.
  total: {
    ...typography.balanceRounded,
    textAlign: 'center',
    color: light.wallet.ink,
    includeFontPadding: false,
  },
  // Centred over the figure and free to run past it: a short balance ($0.00) is narrower than the row.
  mask: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: -spacing.xxl * 2,
    right: -spacing.xxl * 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs + dp(2),
  },
});
