import { StyleSheet, Text, View } from 'react-native';

import { Loader } from '@/components/feedback/Loader';
import { PressableScale } from '@/components/ui/PressableScale';
import { colors, layout, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

type ButtonVariant = 'primary' | 'secondary';

type ButtonProps = {
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
  disabled?: boolean;
  loading?: boolean;
  variant?: ButtonVariant;
  /**
   * Scale the button shrinks to while pressed. Pass `1` for no press animation.
   * Mirrors the pressable's own default: `exactOptionalPropertyTypes` rules out
   * forwarding `undefined` to fall back to it.
   */
  pressedScale?: number;
};

export function Button({
  label,
  onPress,
  accessibilityHint,
  disabled = false,
  loading = false,
  variant = 'primary',
  pressedScale = motion.pressScale,
}: ButtonProps) {
  const unavailable = disabled || loading;

  return (
    <PressableScale
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      onPress={onPress}
      pressedScale={pressedScale}
      style={[
        styles.base,
        variant === 'primary' ? styles.primary : styles.secondary,
        unavailable && styles.disabled,
      ]}
    >
      {loading ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Loader
            color={
              variant === 'primary' ? colors.onAccent : colors.textPrimary
            }
          />
        </View>
      ) : (
        <Text
          style={[
            styles.label,
            variant === 'primary' ? styles.primaryLabel : styles.secondaryLabel,
          ]}
        >
          {label}
        </Text>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: dp(56),
    minWidth: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  primary: {
    backgroundColor: colors.accent,
  },
  secondary: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  disabled: {
    opacity: 0.45,
  },
  label: {
    ...typography.label,
    textAlign: 'center',
  },
  primaryLabel: {
    color: colors.onAccent,
  },
  secondaryLabel: {
    color: colors.textPrimary,
  },
});
