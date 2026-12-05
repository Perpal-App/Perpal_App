import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CardField } from '@/features/portfolio/components/cardForm/CardField';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';

/**
 * A choice between a few options inside a card field: the chosen one is a white pill on the field's
 * grey (the iOS segmented control), the others are plain labels. One line, equal widths.
 */
export function SegmentedField<T extends string>({
  disabled = false,
  label,
  onSelect,
  options,
  selected,
}: {
  readonly disabled?: boolean;
  readonly label: string;
  readonly onSelect: (id: T) => void;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly selected: T;
}) {
  return (
    <CardField label={label}>
      <View accessibilityRole="radiogroup" style={styles.track}>
        {options.map((option) => {
          const on = option.id === selected;
          return (
            <Pressable
              accessibilityLabel={option.label}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              key={option.id}
              onPress={() => onSelect(option.id)}
              style={({ pressed }) => [
                styles.option,
                on && styles.optionOn,
                pressed && !on && styles.optionPressed,
                disabled && styles.disabled,
              ]}
            >
              <Text style={[styles.label, on && styles.labelOn]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </CardField>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', gap: spacing.xs },
  option: {
    flex: 1,
    minHeight: layout.minTouchTarget - spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
  },
  optionOn: { backgroundColor: light.sheet },
  optionPressed: { backgroundColor: colors.controlFill },
  disabled: { opacity: 0.4 },
  // 6.26:1 unselected on the field; 16.86:1 selected on white.
  label: { ...typography.label, color: colors.textSecondary },
  labelOn: { color: colors.textPrimary },
});
