import { startTransition, useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { OBJECT3D_OPTICAL_LIFT } from '@/assets/svg/icons3d/Object3D';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const CHIP_HEIGHT = dp(36);
const ICON_SIZE = dp(18);
const PRESSED_SCALE = 0.95;
/** The chosen chip's raised edge, the same depth language as the raised buttons. */
const LIP = dp(3);
const { filterChip } = motion;
const FADE_IN = { duration: filterChip.fadeInMs, easing: Easing.out(Easing.quad) } as const;
const FADE_OUT = { duration: filterChip.fadeOutMs, easing: Easing.out(Easing.quad) } as const;

export type FilterChipTone = keyof typeof light.filterKey;

export type FilterChip<T extends string> = {
  readonly id: T;
  readonly label: string;
  readonly icon: Icon3DName;
  /** The icon's own hue, which the chip takes when chosen. */
  readonly tone: FilterChipTone;
  /** Shown beside the label when known. */
  readonly count?: number | undefined;
};

/**
 * A list's filters as micro badges on one line: each a white pill with its 3D mark and a short label.
 * The chosen one takes its icon's own hue as a raised key (`light.filterKey`): a clear tint of it on
 * a deeper lip, the label in a deep step of the hue, so it reads at a glance and the mark still shows.
 *
 * Choosing is smooth at 60 fps because nothing about it touches layout or waits for React: the tonal
 * layer and the coloured label are stacked over the white chip from the start, and the tap moves one
 * shared index on the UI thread, which pops the new layer in and fades the old one out. The list
 * update is handed to React as a transition after that, so filtering a long list never holds the
 * chip's motion. Transform and opacity only.
 */
export function FilterChips<T extends string>({
  chips,
  inset,
  onSelect,
  selected,
}: {
  readonly chips: readonly FilterChip<T>[];
  readonly inset: number;
  readonly onSelect: (id: T) => void;
  readonly selected: T;
}) {
  const selectedIndex = Math.max(0, chips.findIndex((chip) => chip.id === selected));
  const active = useSharedValue(selectedIndex);
  // Follows the owner when it changes the choice itself (a reset, a restored filter).
  useEffect(() => {
    active.set(selectedIndex);
  }, [active, selectedIndex]);

  return (
    <ScrollView
      accessibilityRole="radiogroup"
      contentContainerStyle={[styles.row, { paddingHorizontal: inset }]}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
    >
      {chips.map((chip, index) => (
        <Chip
          active={active}
          chip={chip}
          index={index}
          key={chip.id}
          on={selected === chip.id}
          onPress={() => {
            if (chip.id === selected) return;
            // The motion first, on the UI thread; the list's re-render after it, as a transition.
            active.set(index);
            startTransition(() => onSelect(chip.id));
          }}
        />
      ))}
    </ScrollView>
  );
}

function Chip<T extends string>({
  active,
  chip,
  index,
  on,
  onPress,
}: {
  readonly active: SharedValue<number>;
  readonly chip: FilterChip<T>;
  readonly index: number;
  readonly on: boolean;
  readonly onPress: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const tone = light.filterKey[chip.tone];
  const pressed = useSharedValue(0);
  const shown = useSharedValue(on ? 1 : 0);
  const grow = useSharedValue(on ? 1 : 0);

  useAnimatedReaction(
    () => active.get() === index,
    (isOn, wasOn) => {
      if (isOn === wasOn) return;
      if (reduceMotion) {
        shown.set(withTiming(isOn ? 1 : 0, FADE_OUT));
        grow.set(isOn ? 1 : 0);
        return;
      }
      shown.set(withTiming(isOn ? 1 : 0, isOn ? FADE_IN : FADE_OUT));
      grow.set(isOn ? withSpring(1, filterChip.select) : withTiming(0, FADE_OUT));
    },
  );

  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.get() * (1 - PRESSED_SCALE) }],
  }));
  const layerStyle = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ scale: filterChip.fromScale + (1 - filterChip.fromScale) * grow.get() }],
  }));
  const inkStyle = useAnimatedStyle(() => ({ opacity: shown.get() }));

  return (
    <Pressable
      accessibilityLabel={chip.count === undefined ? chip.label : `${chip.label}, ${chip.count}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      hitSlop={6}
      onPress={onPress}
      onPressIn={() => pressed.set(withSpring(1, motion.tabBar.press))}
      onPressOut={() => pressed.set(withSpring(0, motion.tabBar.press))}
    >
      <Animated.View style={[styles.chip, pressStyle]}>
        <Animated.View
          pointerEvents="none"
          style={[styles.layer, { backgroundColor: tone.fill, borderBottomColor: tone.lip }, layerStyle]}
        />
        {/* Lifted by the object's own drop and shadow, so it centres on the label's line, not below it. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
          <Icon3D name={chip.icon} size={ICON_SIZE} />
        </View>
        <View>
          <Text style={styles.label}>
            {chip.label}
            {chip.count === undefined ? null : <Text style={styles.count}>{` ${chip.count}`}</Text>}
          </Text>
          {/* The same text in the hue's ink, over the grey one: a cross-fade, never a re-layout. */}
          <Animated.Text
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.label, styles.ink, { color: tone.ink }, inkStyle]}
          >
            {chip.label}
            {chip.count === undefined ? null : (
              <Text style={[styles.count, { color: tone.ink }]}>{` ${chip.count}`}</Text>
            )}
          </Animated.Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs, paddingBottom: dp(2) },
  // White on the page with a hairline, so every chip reads as its own control (1.16:1 plus the edge).
  chip: {
    height: CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs - dp(2),
    paddingLeft: spacing.sm - dp(2),
    paddingRight: spacing.sm,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // The chosen chip's tonal key, covering the white one (and its hairline) edge to edge.
  layer: {
    position: 'absolute',
    top: -StyleSheet.hairlineWidth,
    left: -StyleSheet.hairlineWidth,
    right: -StyleSheet.hairlineWidth,
    bottom: -StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    borderBottomWidth: LIP,
  },
  icon: { transform: [{ translateY: -ICON_SIZE * OBJECT3D_OPTICAL_LIFT }] },
  // 7.81:1 on white.
  label: { ...typography.label, color: colors.textSecondary },
  ink: { position: 'absolute', left: 0, top: 0 },
  count: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
