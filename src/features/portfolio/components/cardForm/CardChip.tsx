import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** Visual height. `hitSlop` brings the touch target to the 48 minimum. */
const CHIP_HEIGHT = dp(36);
const SLOP = (layout.minTouchTarget - CHIP_HEIGHT) / 2;

/**
 * A small white pill for a secondary action inside a field (Max, Paste): a raised object on the
 * field's grey, its label in neutral ink. Pressed is the violet state layer
 * over white. Dimmed only while it has nothing to do.
 */
export function CardChip({
  accessibilityHint,
  disabled = false,
  label,
  onPress,
}: {
  readonly accessibilityHint?: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={SLOP}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    height: CHIP_HEIGHT,
    flexShrink: 0,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  pressed: { backgroundColor: light.chipPressedFill },
  disabled: { opacity: 0.4 },
  // Neutral ink, 16.86:1 on white: the card's one accent is its action button.
  label: { ...typography.label, color: colors.textPrimary },
});
