import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { RollingNumber } from '@/features/trade/components/orderTicket/RollingNumber';
import { colors, gradients, interfaceType, radii, spacing } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const STEP_SIZE = dp(48);
const STEP_GLYPH = dp(20);
/** The figure scales with the reader's text size, but not so far it crowds the steppers out. */
const FIGURE_TEXT_SCALE = 1.2;

/**
 * The leverage figure between a minus and a plus.
 *
 * Integers only, `1` to `max`: that is what the order builder accepts, and a figure shown as `10.0×`
 * would promise a precision the venue does not take. A step that would leave the range is not offered —
 * its button is disabled rather than silently doing nothing.
 */
export function LeverageStepper({
  max,
  onChange,
  value,
}: {
  readonly max: number;
  readonly onChange: (next: number) => void;
  readonly value: number;
}) {
  const step = (delta: number) => {
    const next = Math.min(Math.max(value + delta, 1), max);
    if (next === value) return;
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    onChange(next);
  };

  return (
    <View style={styles.stepper}>
      <StepButton disabled={value <= 1} glyph="remove" label="Decrease leverage" onPress={() => step(-1)} />
      <LeverageFigure value={value} />
      <StepButton disabled={value >= max} glyph="add" label="Increase leverage" onPress={() => step(1)} />
    </View>
  );
}

/**
 * The figure, rolling its changed digits up for a higher multiple and down for a lower one.
 *
 * The direction is settled in the same render as the value, as state adjusted during render, so the digits
 * that arrive with a change always roll the way it went, however fast changes come.
 */
function LeverageFigure({ value }: { readonly value: number }) {
  const [shown, setShown] = useState<{ readonly direction: 1 | -1; readonly value: number }>({
    direction: 1,
    value,
  });
  if (shown.value !== value) setShown({ direction: value > shown.value ? 1 : -1, value });

  return (
    <View
      accessibilityLabel={`${value}× leverage`}
      accessibilityLiveRegion="polite"
      accessible
      style={styles.figure}
    >
      <RollingNumber
        direction={shown.direction}
        maxFontSizeMultiplier={textCap(FIGURE_TEXT_SCALE)}
        style={styles.figureValue}
        value={value}
      />
      <Text maxFontSizeMultiplier={textCap(FIGURE_TEXT_SCALE)} style={styles.figureUnit}>×</Text>
    </View>
  );
}

/** A round control in the app's raised material, the same object as the market header's back button. */
function StepButton({
  disabled,
  glyph,
  label,
  onPress,
}: {
  readonly disabled: boolean;
  readonly glyph: 'add' | 'remove';
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.step, disabled && styles.stepDisabled]}
    >
      <LinearGradient
        colors={gradients.surfaceRaise.colors}
        end={{ x: 0.5, y: 1 }}
        locations={gradients.surfaceRaise.locations}
        start={{ x: 0.5, y: 0 }}
        style={styles.stepFill}
      >
        <Ionicons color={colors.textPrimary} name={glyph} size={STEP_GLYPH} />
      </LinearGradient>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Flush with the card's 16 edge, the header's mark and chevron above the two buttons.
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  step: {
    width: STEP_SIZE,
    height: STEP_SIZE,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.pill,
  },
  stepFill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stepDisabled: { opacity: 0.4 },
  // `flex: 1` holds the steppers at the edges whatever width the number takes, so `9×` to `10×` never
  // moves the controls either side of it.
  figure: { flex: 1, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: dp(2) },
  figureValue: { ...interfaceType.amountLarge, color: colors.textPrimary },
  figureUnit: { ...interfaceType.amountUnit, color: colors.textMuted },
});
