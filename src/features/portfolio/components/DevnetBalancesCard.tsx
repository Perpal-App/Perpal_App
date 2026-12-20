import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { formatAmountWithCommas, type Amount } from '@/domain/money/amount';
import { useDevnetBalances } from '@/features/portfolio/hooks/useDevnetBalances';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';

export function DevnetBalancesCard({ owner, hidden }: {
  readonly owner: string;
  readonly hidden: boolean;
}) {
  const { balances, status, refresh } = useDevnetBalances(owner);
  const loading = status === 'loading';
  const failed = status === 'error';
  return (
    <View style={styles.card}>
      <View style={styles.line}>
        <Text accessibilityRole="header" style={styles.heading}>Devnet balances</Text>
        <PressableScale
          accessibilityLabel={loading ? 'Refreshing devnet balances' : 'Refresh devnet balances'}
          accessibilityRole="button"
          accessibilityState={{ busy: loading, disabled: loading }}
          disabled={loading}
          onPress={refresh}
          style={styles.refresh}
        >
          <Text style={loading ? styles.note : styles.link}>
            {loading ? 'Updating…' : failed ? 'Retry' : 'Refresh'}
          </Text>
        </PressableScale>
      </View>
      {failed ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>Couldn’t load test funds.</Text>
      ) : (
        <>
          <BalanceRow amount={balances?.sol} hidden={hidden} symbol="SOL" />
          <BalanceRow amount={balances?.usdc} hidden={hidden} symbol="USDC" />
          <Text style={styles.note}>Test funds don’t count toward your total.</Text>
        </>
      )}
    </View>
  );
}

function BalanceRow({ amount, hidden, symbol }: {
  readonly amount: Amount | undefined;
  readonly hidden: boolean;
  readonly symbol: 'SOL' | 'USDC';
}) {
  const value = amount && !hidden ? formatAmountWithCommas(amount) : null;
  return (
    <View
      accessible
      accessibilityLabel={`Devnet ${symbol}, ${hidden ? 'hidden' : value ?? 'loading'}`}
      style={styles.line}
    >
      <Text style={styles.symbol}>{symbol}</Text>
      <Text style={styles.amount}>{hidden ? '•••••' : value ?? '—'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    paddingTop: spacing.xxs,
    gap: spacing.xs,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    rowGap: spacing.xxs,
  },
  heading: { ...typography.rowLabel, color: light.text },
  refresh: { minHeight: layout.minTouchTarget, minWidth: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...typography.label, color: light.link },
  symbol: { ...typography.assetTicker, color: light.text },
  amount: { ...typography.assetValue, color: light.text, textAlign: 'right', marginLeft: 'auto' },
  note: { ...typography.assetDetail, color: light.textSecondary },
});
