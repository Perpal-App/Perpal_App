import { NATIVE_MINT } from '@solana/spl-token';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import { usePortfolioDigest } from '@/features/portfolio/hooks/usePortfolioDigest';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import {
  DIGEST_USD_DECIMALS, DIGEST_WINDOW_MS, type DigestCoverage, type DigestDriver,
} from '@/integrations/solana/portfolioDigestProtocol';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import { closeActionCard } from '@/storage/actionCard';
import { colors, layout, spacing, typography } from '@/theme/tokens';

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const coverageText: Record<DigestCoverage, string> = {
  complete: 'Spot and Phoenix',
  spot_only: 'Spot only · Phoenix performance unavailable',
  partial_spot: 'Some wallet activity or prices are missing',
  unavailable: 'Wallet history is unavailable',
};

export function PortfolioDigestSection({ active, metadata }: {
  readonly active: boolean;
  readonly metadata: TokenMetadataMap | undefined;
}) {
  const { report, loading, failed, retry } = usePortfolioDigest(active);
  const completed = report?.completedPerps;
  const router = useRouter();
  const showHistory = (trades: boolean) => {
    closeActionCard();
    router.push({ pathname: '/history', params: {
      ...(trades ? { filter: 'trade' } : {}),
      ...(report === null ? {} : { from: String(report.startAtMs), to: String(report.endAtMs) }),
    } });
  };
  const openDriver = (driver: DigestDriver) => {
    if (driver.kind === 'spot' && isSwapMint(driver.asset)) {
      closeActionCard();
      router.push({ pathname: '/token/[mint]', params: { mint: driver.asset } });
      return;
    }
    showHistory(driver.kind === 'phoenix');
  };

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {report === null || report.endAtMs - report.startAtMs === DIGEST_WINDOW_MS
          ? 'Last 7 days' : `Since ${dates.format(report.startAtMs)}`}
      </Text>
      {report === null ? (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {loading ? 'Loading performance…' : 'Performance is unavailable'}
        </Text>
      ) : (
        <>
          <Text style={styles.note}>{dates.format(report.startAtMs)} – {dates.format(report.endAtMs)}</Text>
          {report.performanceUsdUnits === null ? (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              {report.coverage === 'unavailable' ? coverageText.unavailable : 'Wallet performance unavailable'}
            </Text>
          ) : (
            <View style={styles.total}>
              <Text style={styles.note}>{report.coverage === 'complete' ? 'Estimated net performance' : 'Estimated spot performance'}</Text>
              <Text style={styles.figure}>{dollars(report.performanceUsdUnits, true)}</Text>
            </View>
          )}
          {report.performanceUsdUnits === null ? null : <Text style={styles.note}>{coverageText[report.coverage]}</Text>}
          {report.moneyInUsdUnits === null || report.moneyOutUsdUnits === null ? null : (
            <View>
              <FigureRow label="Money in" value={dollars(report.moneyInUsdUnits)} />
              <FigureRow label="Money out" value={dollars(report.moneyOutUsdUnits)} />
            </View>
          )}
          {report.drivers.length === 0 ? null : (
            <View>
              <Text accessibilityRole="header" style={styles.heading}>What moved it</Text>
              {report.drivers.map((driver) => (
                <Pressable accessibilityHint="Opens details" accessibilityRole="button" key={`${driver.kind}:${driver.asset}`}
                  onPress={() => openDriver(driver)}>
                  <FigureRow label={driverLabel(driver, metadata)} value={dollars(driver.usdUnits, true)} />
                </Pressable>
              ))}
            </View>
          )}
          {completed === undefined || completed === null ? null : (
            <View>
              <FigureRow label="Perps trades closed" value={String(completed.count)} />
              {report.coverage !== 'complete' && completed.count > 0 && completed.netPnlUsdUnits !== null
                ? <FigureRow label="Net P&L on closed perps" value={dollars(completed.netPnlUsdUnits, true)} /> : null}
            </View>
          )}
          {report.performanceUsdUnits === null && (completed === undefined || completed === null) ? null : (
            <View>
              <Text style={styles.note}>Updated {dates.format(report.updatedAtMs)}</Text>
              {report.usesCoinGeckoPrices === true ? <CoinGeckoCredit label="Spot prices by CoinGecko" /> : null}
            </View>
          )}
        </>
      )}
      {report !== null && loading ? <Text accessibilityLiveRegion="polite" style={styles.note}>Refreshing…</Text> : null}
      {failed && report !== null && report.coverage !== 'unavailable'
        ? <Text accessibilityLiveRegion="polite" style={styles.note}>Couldn’t refresh this report</Text> : null}
      {(failed || (!loading && report?.coverage === 'partial_spot')) ? (
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading }} disabled={loading} onPress={retry}>
          <FigureRow label="Retry performance" />
        </Pressable>
      ) : null}
    </View>
  );
}

function FigureRow({ label, value }: { readonly label: string; readonly value?: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      {value === undefined ? null : <Text style={styles.value}>{value}</Text>}
    </View>
  );
}

function driverLabel(driver: DigestDriver, metadata: TokenMetadataMap | undefined): string {
  if (driver.kind === 'phoenix') return 'Phoenix perps';
  if (driver.kind === 'fees') return 'Solana network fees';
  if (driver.kind === 'rent') return 'Solana account rent';
  if (driver.asset === NATIVE_MINT.toBase58()) return 'SOL';
  const config = readAppConfig();
  if (config.ok && driver.asset === config.value.perps.usdcMint) return 'USDC';
  if (config.ok && driver.asset === config.value.perps.usdtMint) return 'USDT';
  return metadata?.get(driver.asset)?.symbol ?? `Token ${driver.asset.slice(0, 4)}…`;
}

function dollars(value: string, signed = false): string {
  const units = BigInt(value);
  const negative = units < 0n;
  const magnitude = negative ? -units : units;
  const sign = negative ? '−' : signed && magnitude > 0n ? '+' : '';
  if (magnitude > 0n && magnitude < 10_000n) return `${sign}<$0.01`;
  return sign + formatDetailedUsd(amountFromBaseUnits(magnitude, DIGEST_USD_DECIMALS));
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  heading: { ...typography.rowFigure, color: colors.textPrimary },
  note: { ...typography.bodyCompact, color: colors.textSecondary },
  total: { gap: spacing.xxs },
  figure: { ...typography.analysisTotal, color: colors.textPrimary },
  row: {
    minHeight: layout.minTouchTarget, flexDirection: 'row', flexWrap: 'wrap',
    justifyContent: 'space-between', alignItems: 'center', columnGap: spacing.sm,
  },
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textPrimary },
  value: { ...typography.rowFigure, flexShrink: 1, color: colors.textPrimary },
});
