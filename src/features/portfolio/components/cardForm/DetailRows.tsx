import { StyleSheet, Text, View } from 'react-native';

import { colors, spacing, typography } from '@/theme/tokens';

export type DetailRow = {
  readonly label: string;
  readonly value: string;
  /** The row the reader checks last (a total): set a step heavier. */
  readonly emphasis?: boolean;
};

/**
 * Label and value rows for a review or quote: labels left in the muted colour, values right in the
 * primary colour with tabular digits, one row per fact so a reader can scan for the one that is
 * wrong; an emphasised row (a total) sits under a rule. Values may wrap; they are never cut.
 */
export function DetailRows({ rows }: { readonly rows: readonly DetailRow[] }) {
  return (
    <View style={styles.rows}>
      {rows.map((row) => (
        <View key={row.label} style={[styles.row, row.emphasis && styles.totalRow]}>
          <Text style={[styles.label, row.emphasis && styles.emphasisLabel]}>{row.label}</Text>
          <Text selectable style={[styles.value, row.emphasis && styles.emphasis]}>{row.value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  // Labels in the secondary ink (6.26:1 on a field, 7.36:1 on the card); values in the primary ink
  // and a step heavier (13.51:1 / 15.87:1), so the figure is what the eye lands on in each row.
  label: { ...typography.bodyCompact, flexShrink: 0, color: colors.textSecondary },
  value: {
    ...typography.label,
    flexShrink: 1,
    textAlign: 'right',
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  // The total: label and figure both in the primary ink, the figure a size up.
  emphasisLabel: { ...typography.label, color: colors.textPrimary },
  emphasis: { ...typography.rowLabel },
  // A total is set apart by a rule above it, the way a receipt sums its lines.
  totalRow: {
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderStrong,
  },
});
