import * as Haptics from 'expo-haptics';
import { createContext, useContext, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { PressableScale } from '@/components/ui/PressableScale';
import { colors, layout, light, motion, radii, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The gap the two fields already had: the button sits on it, adding no height. */
const GAP = spacing.xs;
const FACE = dp(40);
/** The ring in the card's own colour: it cuts an arc out of both fields, like a notch. */
const RING = spacing.xxs;
const BUTTON = FACE + RING * 2;
const ICON = dp(24);
const { swapFlip } = motion;
const OUT = { duration: swapFlip.outMs, easing: Easing.in(Easing.quad) } as const;
const IN = { duration: swapFlip.inMs, easing: Easing.out(Easing.cubic) } as const;
/** The flip's progress, shared with the slots inside the two sides (0 at rest, 1 changed over). */
const FlipContext = createContext<SharedValue<number> | null>(null);

/**
 * Something inside one side that changes when the sides swap: the token chip, the figure. Only these
 * move on a flip, so the two cards, their labels and their sizes stay exactly where they are. On the
 * top side the slot slips down a few points as it fades, on the bottom side up, and the new content
 * comes back the same way, so each side's token reads as having gone to the other side.
 */
export function SwapSideSlot({ children, side }: { readonly children: ReactNode; readonly side: 'top' | 'bottom' }) {
  const progress = useContext(FlipContext);
  const style = useAnimatedStyle(() => {
    const p = progress === null ? 0 : progress.get();
    return {
      opacity: 1 - p,
      transform: [{ translateY: (side === 'top' ? 1 : -1) * p * swapFlip.travel }, { scale: 1 - p * 0.04 }],
    };
  });
  return <Animated.View style={style}>{children}</Animated.View>;
}

/**
 * The swap form's two sides with the flip control between them, sitting on the 8 gap the fields
 * already had (no extra space): a white disc ringed in the card's colour, so it notches an arc out of
 * both fields, holding the 3D swap mark.
 *
 * Tapping it swaps the sides the way iOS swaps two rows: the mark turns half a turn on a spring, and
 * only what changes (each side's token and figure, wrapped in `SwapSideSlot`) slips toward the other
 * side and fades, changes over on the frame it is hidden, and settles back. The cards themselves never
 * move or resize. Transform and opacity only, on the UI thread; JavaScript only learns when to change
 * the sides. Reduced motion: the sides change at once and the mark does not turn.
 */
export function SwapSides({
  bottom,
  disabled,
  onFlip,
  top,
}: {
  readonly bottom: ReactNode;
  readonly disabled: boolean;
  readonly onFlip: () => void;
  readonly top: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);
  const turn = useSharedValue(0);
  const busy = useSharedValue(0);

  const flip = () => {
    if (disabled || busy.get() === 1) return;
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    if (reduceMotion) {
      onFlip();
      return;
    }
    busy.set(1);
    turn.set(withSpring(turn.get() + 180, swapFlip.turn));
    progress.set(withTiming(1, OUT, (done) => {
      if (done !== true) return;
      runOnJS(onFlip)();
      progress.set(withTiming(0, IN, () => busy.set(0)));
    }));
  };

  const iconStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));

  return (
    <FlipContext.Provider value={progress}>
    <View>
      {top}
      {/* The gap itself, holding the control centred on it above both fields. */}
      <View style={styles.gap}>
        <PressableScale
          accessibilityHint="Swaps what you pay and what you receive"
          accessibilityLabel="Swap tokens"
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          hitSlop={(layout.minTouchTarget - BUTTON) / 2}
          onPress={flip}
          style={styles.button}
        >
          <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={iconStyle}>
            <Icon3D name="swap" size={ICON} />
          </Animated.View>
        </PressableScale>
      </View>
      {bottom}
    </View>
    </FlipContext.Provider>
  );
}

const styles = StyleSheet.create({
  // Above the field after it, so the disc and its ring draw over both.
  gap: { height: GAP, zIndex: 2, elevation: 2, alignItems: 'center' },
  button: {
    position: 'absolute',
    top: (GAP - BUTTON) / 2,
    width: BUTTON,
    height: BUTTON,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: RING,
    borderColor: colors.surface,
    backgroundColor: light.sheet,
  },
});
