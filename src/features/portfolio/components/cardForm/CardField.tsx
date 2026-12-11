import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { colors, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** Padding inside a field, so anything in a field's corner takes 24 − 16 = 8 (concentric). */
export const FIELD_PADDING = spacing.md;
/** Height of the line under a field's value (available balance, Max), held so nothing shifts. */
export const FIELD_FOOT_HEIGHT = dp(36);

/**
 * One field in a card form: a grey surface one radius step inside the card (24 in 40), with its
 * label always shown at the top (never only a placeholder) and an optional control on the label's
 * line. Every card form is built from these, so labels, values, padding, and corners match.
 */
export function CardField({
  accessory,
  children,
  label,
  style,
}: {
  readonly accessory?: ReactNode;
  readonly children: ReactNode;
  /** Left out when the field's own control already says what it is (the alert's Above or Below switch). */
  readonly label?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.field, style]}>
      {label === undefined && accessory === undefined ? null : (
        <View style={styles.labelRow}>
          {label === undefined ? null : <Text style={styles.label}>{label}</Text>}
          {accessory}
        </View>
      )}
      {children}
    </View>
  );
}

export const cardFieldStyles = StyleSheet.create({
  /** A row that keeps one height whatever it shows (a value or its placeholder); it only grows at large text sizes. */
  foot: {
    minHeight: FIELD_FOOT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  /** Secondary figure in a field: 6.26:1 on the field. */
  hint: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  hintWarning: { color: colors.negative },
});

const styles = StyleSheet.create({
  field: {
    gap: spacing.xs,
    padding: FIELD_PADDING,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  labelRow: {
    minHeight: dp(18),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  // 6.26:1 on the field.
  label: { ...typography.fieldLabel, color: colors.textSecondary },
});
