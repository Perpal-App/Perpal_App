import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { colors, spacing, typography } from '@/theme/tokens';

/** Labels a source or destination choice in the withdrawal sheet. */
export function WithdrawChoice({
  children,
  label,
}: {
  /** The options. Laid out as an even row, so pass exactly the buttons. */
  readonly children: ReactNode;
  readonly label: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View accessibilityRole="radiogroup" style={styles.options}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  label: {
    ...typography.eyebrow,
    color: colors.textMuted,
  },
  options: { flexDirection: 'row', gap: spacing.sm },
});

/** Even halves of the row. Exported so every panel's options are the same width. */
export const withdrawOptionStyle = StyleSheet.create({
  option: { flex: 1, minWidth: 0 },
}).option;
