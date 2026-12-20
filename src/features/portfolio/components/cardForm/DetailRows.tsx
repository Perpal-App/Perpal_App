import * as Clipboard from 'expo-clipboard';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { TransactionLink } from '@/components/ui/TransactionLink';
import { validTransactionHash, type TransactionNetwork } from '@/integrations/solana/transactionExplorer';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { showAppToast } from '@/storage/appToast';
import { colors, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';
const COPY_GLYPH = dp(14);
const VALUE_PLACEHOLDER = dp(64);
export type DetailRow = {
  readonly label: string;
  /** Null while the figure is on its way: a shimmer at the value's own height holds the row. */
  readonly value: string | null;
  /** The row the reader checks last (a total): set a step heavier. */
  readonly emphasis?: boolean;
  /** The full value behind a shortened one (an address, a hash): the row copies it on tap. */
  readonly copy?: string;
  readonly network?: TransactionNetwork;
};
/**
 * Label and value rows for a review or quote: labels left in the muted colour, values right in the
 * primary colour with tabular digits, one row per fact so a reader can scan for the one that is
 * wrong; an emphasised row (a total) sits under a rule. Values may wrap; they are never cut. A row
 * with a full value behind it (an address or a transaction hash) shows a copy mark and copies on tap.
 */
export function DetailRows({ rows }: { readonly rows: readonly DetailRow[] }) {
  return (
    <View style={styles.rows}>
      {rows.map((row) => {
        if (row.network && row.copy && validTransactionHash(row.copy)) {
          return <TransactionLink key={row.label} network={row.network} signature={row.copy} />;
        }
        const content = (
          <>
            <Text style={[styles.label, row.emphasis && styles.emphasisLabel]}>{row.label}</Text>
            <View style={styles.valueLine}>
              {row.value === null ? (
                <SkeletonText align="right" role="label" width={VALUE_PLACEHOLDER} />
              ) : (
                <Text selectable={row.copy === undefined} style={[styles.value, row.emphasis && styles.emphasis]}>
                  {row.value}
                </Text>
              )}
              {row.copy === undefined ? null : <CopyGlyph />}
            </View>
          </>
        );
        if (row.copy === undefined) {
          return <View key={row.label} style={[styles.row, row.emphasis && styles.totalRow]}>{content}</View>;
        }
        const full = row.copy;
        return (
          <Pressable
            accessibilityHint="Copies it"
            accessibilityLabel={`${row.label}, ${row.value}`}
            accessibilityRole="button"
            hitSlop={{ top: spacing.xs, bottom: spacing.xs }}
            key={row.label}
            onPress={() => void copy(row.label, full)}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}
async function copy(label: string, value: string): Promise<void> {
  try {
    await Clipboard.setStringAsync(value);
    showAppToast({ outcome: 'success', message: `${label === 'Transaction' ? 'Hash' : 'Address'} copied.` });
  } catch {
    showAppToast({ outcome: 'error', message: 'Couldn’t copy it.' });
  }
}
/** Two overlapping sheets, the line family: one colour, 1.8 stroke, round caps and joins. */
function CopyGlyph() {
  return (
    <Svg height={COPY_GLYPH} viewBox="0 0 24 24" width={COPY_GLYPH}>
      <Rect fill="none" height={12} rx={2.5} stroke={colors.textSecondary} strokeWidth={1.8} width={12} x={9} y={9} />
      <Path
        d="M15 5.5V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.5"
        fill="none"
        stroke={colors.textSecondary}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.8}
      />
    </Svg>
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
  valueLine: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2) },
  // Labels in the secondary ink (6.27:1 on a field, 7.36:1 on the card); values in the primary ink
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
  pressed: { opacity: 0.6 },
});
