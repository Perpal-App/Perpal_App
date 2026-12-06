import { StyleSheet, Text, View } from 'react-native';
import { formatCompactUsd } from '@/domain/money/amount';
import { formatPhoenixRatePercent } from '@/integrations/perps/phoenix/phoenixMarketData';
import type { PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, spacing, typography } from '@/theme/tokens';

/**
 * The venue's headline figures under the chart, as plain label and value rows on the page. A figure
 * the venue did not report is left out rather than shown as a dash: the next funding rate only
 * appears when there is one.
 */
export function MarketStatsList({ snapshot }: { readonly snapshot: PhoenixMarketSnapshot | null }) {
  if (snapshot === null) return null;
  const rows = [
    { label: 'Open interest', value: formatCompactUsd(snapshot.openInterest) },
    { label: '24h volume', value: formatCompactUsd(snapshot.volume24h) },
    { label: 'Funding rate', value: formatPhoenixRatePercent(snapshot.fundingRate) },
    { label: 'Next funding rate', value: snapshot.nextFundingRate === null ? null : formatPhoenixRatePercent(snapshot.nextFundingRate) },
  ].filter((row): row is { label: string; value: string } => (
    row.value !== null && row.value.length > 0 && row.value !== '—' && row.value !== '--.--'
  ));
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      {rows.map((row) => (
        <View accessibilityLabel={`${row.label}, ${row.value}`} accessible key={row.label} style={styles.row}>
          <Text numberOfLines={1} style={styles.label}>{row.label}</Text>
          <Text numberOfLines={1} selectable style={styles.value}>{row.value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Set off from the range switch above by a hairline, as the reference does.
  list: {
    gap: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md },
  // 6.78:1 on the page.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  // 14.62:1 on the page; tabular so live figures hold their width.
  value: { ...typography.rowLabel, flexShrink: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
});
