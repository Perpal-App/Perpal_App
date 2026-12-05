import { StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { readAppConfig } from '@/config/appConfig';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { WalletTokenList } from '@/features/portfolio/components/WalletTokenList';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import { colors, spacing, typography } from '@/theme/tokens';

const EMPTY_METADATA: TokenMetadataMap = new Map();

export function WalletAssetsPanel({
  balances,
  legacySnapshot,
  snapshot,
}: {
  readonly balances: WalletBalances | null;
  readonly legacySnapshot: PhoenixPortfolioSnapshot | null;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
}) {
  const metadata = balances?.tokenMetadata ?? EMPTY_METADATA;
  const legacyWallet = balances?.tradingWallet;
  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>Assets</Text>
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Available funds</Text>
        <WalletTokenList metadata={metadata} wallet={balances?.mainWallet ?? null} />
      </View>
      <PhoenixBalance metadata={metadata} snapshot={snapshot} />
      {legacyWallet && (legacyWallet.solLamports > 0n || legacyWallet.holdings.some(({ baseUnits }) => baseUnits > 0n)) ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Previous wallet</Text>
          <WalletTokenList metadata={metadata} wallet={legacyWallet} />
        </View>
      ) : null}
      {legacySnapshot?.initialized ? <PhoenixBalance legacy metadata={metadata} snapshot={legacySnapshot} /> : null}
    </View>
  );
}

function PhoenixBalance({
  legacy = false,
  metadata,
  snapshot,
}: {
  readonly legacy?: boolean;
  readonly metadata: TokenMetadataMap;
  readonly snapshot: PhoenixPortfolioSnapshot | null;
}) {
  const config = readAppConfig();
  const imageUrl = config.ok
    ? metadata.get(config.value.perps.usdcMint)?.imageUrl ?? null
    : null;
  return (
    <View style={styles.providerRow}>
      <TokenLogo url={imageUrl} />
      <View style={styles.providerCopy}>
        <Text style={styles.providerLabel}>{legacy ? 'Previous trading equity' : 'Trading equity'}</Text>
        <Text style={styles.providerName}>Phoenix</Text>
      </View>
      {snapshot === null ? (
        <SkeletonText role="label" width={88} />
      ) : (
        <Text selectable style={styles.providerValue}>
          {decimal(snapshot.accountEquity)} USDC
        </Text>
      )}
    </View>
  );
}

function decimal(value: string): string {
  const match = /^(-?\d+)(?:\.(\d+))?$/u.exec(value);
  if (match === null) return '--';
  const rawWhole = match[1] ?? '0';
  const negative = rawWhole.startsWith('-');
  const digits = negative ? rawWhole.slice(1) : rawWhole;
  const whole = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const fraction = match[2]?.replace(/0+$/u, '') ?? '';
  const formatted = fraction.length === 0 ? whole : `${whole}.${fraction}`;
  return negative ? `-${formatted}` : formatted;
}

const styles = StyleSheet.create({
  container: { gap: spacing.lg },
  title: { ...typography.heading, color: colors.textPrimary },
  section: { gap: spacing.sm },
  sectionTitle: { ...typography.label, color: colors.textPrimary },
  providerRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingBottom: spacing.sm,
  },
  providerCopy: { flex: 1, minWidth: 0, gap: 1 },
  providerLabel: { ...typography.label, color: colors.textPrimary },
  providerName: { ...typography.caption, color: colors.textSecondary },
  providerValue: {
    ...typography.label,
    maxWidth: '58%',
    color: colors.textPrimary,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
