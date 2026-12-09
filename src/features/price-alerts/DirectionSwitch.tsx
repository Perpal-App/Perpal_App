import * as Haptics from 'expo-haptics';
import { memo, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import type { AlertDirection } from '@/integrations/price-alerts/protocol';
import { layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const HEIGHT = layout.minTouchTarget;
/** The gap between the white track's edge and the thumb, all round. */
const INSET = dp(4);
/** The thumb's raised edge: its tinted face sits this far above a deeper lip, as the raised buttons do. */
const LIP = dp(3);
const ICON = dp(20);
const OPTIONS = [
  { id: 'above', label: 'Above', icon: 'up', ink: light.filterTone.green.ink },
  { id: 'below', label: 'Below', icon: 'down', ink: light.filterTone.red.ink },
] as const;
const { green, red } = light.filterTone;

/**
 * Above or below, as one gamified switch: a white track on the field's grey, and in it a raised thumb in its
 * direction's colour (a pastel green or red face on a deeper lip of the same hue) that slides between the
 * two halves on the segment spring, its colour cross-fading as it goes. Each half is its 3D arrow and its
 * word; the chosen word takes its direction's ink, cross-faded by how much of the thumb is over it.
 *
 * Measured once on layout (half the width), then transform and opacity only on the UI thread: nothing is
 * laid out again while it moves. Under reduce motion the thumb and the colours change in place.
 */
export const DirectionSwitch = memo(function DirectionSwitch({ disabled, onSelect, selected }: {
  readonly disabled: boolean;
  readonly onSelect: (direction: AlertDirection) => void;
  readonly selected: AlertDirection;
}) {
  const reduceMotion = useReducedMotion();
  const index = selected === 'below' ? 1 : 0;
  const [half, setHalf] = useState(0);
  const segment = useSharedValue(0);
  const position = useSharedValue(index);
  useEffect(() => {
    position.set(reduceMotion ? index : withSpring(index, motion.segment.slide));
  }, [index, position, reduceMotion]);
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const next = (nativeEvent.layout.width - INSET * 2) / 2;
    segment.set(next);
    setHalf(next);
  };
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() * segment.get() }] }));
  // The thumb's colour follows it: green over Above, red over Below, cross-faded as it travels.
  const belowStyle = useAnimatedStyle(() => ({ opacity: Math.min(Math.max(position.get(), 0), 1) }));
  return (
    <View
      accessibilityLabel="Alert direction"
      accessibilityRole="radiogroup"
      onLayout={onLayout}
      style={[styles.track, disabled && styles.disabled]}
    >
      {half > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.thumb, { width: half }, thumbStyle]}>
          <View style={[styles.lip, { backgroundColor: green.lip }]} />
          <View style={[styles.face, { backgroundColor: green.fill }]} />
          <Animated.View style={[StyleSheet.absoluteFill, belowStyle]}>
            <View style={[styles.lip, { backgroundColor: red.lip }]} />
            <View style={[styles.face, { backgroundColor: red.fill }]} />
          </Animated.View>
        </Animated.View>
      ) : null}
      {OPTIONS.map((option, at) => (
        <Pressable
          accessibilityLabel={option.label}
          accessibilityRole="radio"
          accessibilityState={{ checked: at === index, disabled }}
          disabled={disabled}
          key={option.id}
          onPress={() => {
            if (option.id === selected) return;
            if (Platform.OS === 'ios') void Haptics.selectionAsync();
            onSelect(option.id);
          }}
          style={styles.segment}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D grounded name={option.icon} size={ICON} />
          </View>
          <Label index={at} ink={option.ink} label={option.label} position={position} />
        </Pressable>
      ))}
    </View>
  );
});

/** The word twice, its direction's ink over the quiet ink, cross-faded by the thumb: no colour animation. */
function Label({ index, ink, label, position }: {
  readonly index: number;
  readonly ink: string;
  readonly label: string;
  readonly position: SharedValue<number>;
}) {
  const chosenStyle = useAnimatedStyle(() => ({ opacity: nearness(position.get(), index) }));
  const quietStyle = useAnimatedStyle(() => ({ opacity: 1 - nearness(position.get(), index) }));
  return (
    <View>
      <Animated.Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.label, { color: ink }, chosenStyle]}>
        {label}
      </Animated.Text>
      <Animated.View style={[StyleSheet.absoluteFill, quietStyle]}>
        <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.label, styles.quiet]}>{label}</Text>
      </Animated.View>
    </View>
  );
}

function nearness(position: number, index: number): number {
  'worklet';
  return Math.min(Math.max(1 - Math.abs(position - index), 0), 1);
}

const styles = StyleSheet.create({
  // A white track on the field's grey (1.25:1 plus its shape), so the unchosen half reads as a control of
  // its own instead of melting into the field; the tinted thumb is the one raised thing in it.
  track: {
    height: HEIGHT + INSET * 2,
    flexDirection: 'row',
    padding: INSET,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  disabled: { opacity: 0.5 },
  // The thumb: its direction's pastel face on a deeper lip of the same hue, a raised pill.
  thumb: {
    position: 'absolute',
    top: INSET,
    bottom: INSET,
    left: INSET,
  },
  lip: {
    ...StyleSheet.absoluteFill,
    top: LIP,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
  },
  face: {
    ...StyleSheet.absoluteFill,
    bottom: LIP,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
  },
  // Centred on the white face, above its lip.
  segment: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingBottom: LIP,
  },
  // Poppins SemiBold 16; green ink 4.9:1 and red 5.9:1 on their thumbs, the quiet ink 6.0:1 on the white track.
  label: { ...typography.optionTitle },
  quiet: { color: light.textSecondary },
});
