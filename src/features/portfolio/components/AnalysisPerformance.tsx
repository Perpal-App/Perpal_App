import { NATIVE_MINT } from '@solana/spl-token';
import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { CoinGeckoBadge } from '@/components/ui/CoinGeckoCredit';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import {
  DIGEST_USD_DECIMALS, DIGEST_WINDOW_MS, type DigestDriver, type PortfolioDigest,
} from '@/integrations/solana/portfolioDigestProtocol';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const CELL_ICON = dp(22);
const MOVER_MARK = dp(32);
const MASK = '••••';
const CAP = textCap(1.15);
/** The week as days, never times: `Dec 2 – Dec 9`. */
const days = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const cutoffTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

type Tone = 'up' | 'down' | 'flat';

/**
 * The week, as the analysis screen's second half. A heading and its dates on a key; money in and out side
 * by side; the week's net change, closed trades and their P&L as three plain figures; the biggest movers,
 * each with its own logo or object, opening its token or the history. Words are kept to the figures'
 * names: the numbers carry the rest. `hidden` masks dollars, never counts.
 */
export function AnalysisPerformance({ hidden, loading, logoFor, metadata, onOpenDriver, report }: {
  readonly hidden: boolean;
  readonly loading: boolean;
  /** A token's logo by mint, from the holdings and the wallet's metadata. */
  readonly logoFor: (mint: string) => string | null;
  readonly metadata: TokenMetadataMap | undefined;
  readonly onOpenDriver: (driver: DigestDriver) => void;
  readonly report: PortfolioDigest | null;
}) {
  const money = (value: string | null, signed = false) => (value === null ? '–' : hidden ? MASK : dollars(value, signed));
  const fullWeek = report === null || report.endAtMs - report.startAtMs === DIGEST_WINDOW_MS;
  const heading = <Heading range={report === null ? null : `${days.format(report.startAtMs)} – ${days.format(report.endAtMs)}`} title={fullWeek ? 'This week' : 'So far'} />;
  if (report === null) {
    return loading ? (
      <View style={styles.section}>
        {heading}
        <PerformancePlaceholder />
      </View>
    ) : null;
  }
  const perps = report.completedPerps;
  const net = report.performanceUsdUnits;
  const hasFlows = report.moneyInUsdUnits !== null && report.moneyOutUsdUnits !== null;
  const netLabel = report.coverage === 'complete' ? 'Net' : report.coverage === 'spot_only' ? 'Wallet net' : 'Partial net';
  const performanceCells = [
    ...(net === null ? [] : [{ icon: arrowFor(net), label: netLabel, tone: toneOf(net), value: money(net, true) }]),
    ...(perps == null ? [] : [{ icon: 'bag' as const, label: 'Perps closed', value: String(perps.count) }]),
    ...(perps?.netPnlUsdUnits == null ? [] : [{
      icon: arrowFor(perps.netPnlUsdUnits), label: 'Perps P&L', tone: toneOf(perps.netPnlUsdUnits), value: money(perps.netPnlUsdUnits, true),
    }]),
  ];
  if (!hasFlows && report.completedSwaps == null && performanceCells.length === 0 && report.drivers.length === 0) return null;
  return (
    <View style={styles.section}>
      {heading}
      {!hasFlows && report.completedSwaps == null ? null : (
        <View style={[styles.card, styles.split]}>
          {hasFlows ? (
            <>
              <Cell icon="deposit" label="In" tone="up" value={money(report.moneyInUsdUnits)} />
              <View style={styles.rule} />
              <Cell icon="withdraw" label="Out" value={money(report.moneyOutUsdUnits)} />
            </>
          ) : null}
          {report.completedSwaps == null ? null : (
            <>
              {hasFlows ? <View style={styles.rule} /> : null}
              <Cell icon="swap" label="Swaps" value={String(report.completedSwaps)} />
            </>
          )}
        </View>
      )}
      {performanceCells.length === 0 ? null : (
        <View style={[styles.card, styles.split]}>
          {performanceCells.map((cell, index) => (
            <Fragment key={cell.label}>
              {index === 0 ? null : <View style={styles.rule} />}
              <Cell {...cell} />
            </Fragment>
          ))}
        </View>
      )}
      {net !== null && report.completedSwaps !== undefined ? (
        <Text maxFontSizeMultiplier={CAP} style={styles.caveat}>
          {`${hasFlows ? 'Net and transfers' : 'Net'} as of ${cutoffTime.format(report.endAtMs)}`}
        </Text>
      ) : null}
      {report.drivers.length === 0 ? null : (
        <Group title="Top movers">
          {report.drivers.map((driver) => (
            <MoverRow
              driver={driver}
              hidden={hidden}
              key={`${driver.kind}:${driver.asset}`}
              logoFor={logoFor}
              metadata={metadata}
              onPress={onOpenDriver}
            />
          ))}
        </Group>
      )}
      {report.usesCoinGeckoPrices === true ? <CoinGeckoBadge plain prefix="Powered by" /> : null}
    </View>
  );
}

/** The section's name, and its days on a white key at the right. */
function Heading({ range, title }: { readonly range: string | null; readonly title: string }) {
  return (
    <View style={styles.headingLine}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.heading}>{title}</Text>
      {range === null ? null : (
        <View accessibilityLabel={range} accessible style={styles.rangeKey}>
          <Icon3D grounded name="calendar" size={dp(16)} />
          <FitText containerStyle={styles.rangeBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.range}>{range}</FitText>
        </View>
      )}
    </View>
  );
}

/** One figure: its 3D object over its short name, then the figure large, in its tone's ink. */
function Cell({ icon, label, tone = 'flat', value }: {
  readonly icon: Icon3DName;
  readonly label: string;
  readonly tone?: Tone;
  readonly value: string;
}) {
  return (
    <View accessibilityLabel={`${label}, ${value}`} accessible style={styles.cell}>
      <View style={styles.cellLabelLine}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D grounded name={icon} size={CELL_ICON} />
        </View>
        <FitText containerStyle={styles.cellLabelBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.cellLabel}>{label}</FitText>
      </View>
      <FitText maxFontSizeMultiplier={CAP} minScale={0.65} style={[styles.cellValue, toneInk(tone)]}>{value}</FitText>
    </View>
  );
}

function MoverRow({ driver, hidden, logoFor, metadata, onPress }: {
  readonly driver: DigestDriver;
  readonly hidden: boolean;
  readonly logoFor: (mint: string) => string | null;
  readonly metadata: TokenMetadataMap | undefined;
  readonly onPress: (driver: DigestDriver) => void;
}) {
  const label = driverLabel(driver, metadata);
  const value = hidden ? MASK : dollars(driver.usdUnits, true);
  const logo = driver.kind === 'spot' ? logoFor(driver.asset) : null;
  const icon: Icon3DName = driver.kind === 'phoenix' ? 'tradingAccount' : driver.kind === 'fees' ? 'bolt' : driver.kind === 'rent' ? 'walletCards' : 'coins';
  return (
    <PressableScale accessibilityHint="Opens details" accessibilityLabel={`${label}, ${value}`} accessibilityRole="button"
      onPress={() => onPress(driver)} pressedScale={0.98} style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.mark}>
        {logo === null ? <Icon3D name={icon} size={MOVER_MARK} /> : <TokenLogo size={MOVER_MARK} url={logo} />}
      </View>
      <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.rowLabel}>{label}</Text>
      <FitText containerStyle={styles.rowValueBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={[styles.rowValue, toneInk(toneOf(driver.usdUnits))]}>
        {value}
      </FitText>
    </PressableScale>
  );
}

/** A titled white card of rows, a hairline between each, as the token details group their facts. */
function Group({ children, title }: { readonly children: ReactNode; readonly title: string }) {
  const rows = Children.toArray(children);
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={CAP} style={styles.groupTitle}>{title}</Text>
      <View style={styles.groupCard}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : <View style={styles.divider} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** The cards' shapes while the first read is on its way, so the figures land where they were held. */
function PerformancePlaceholder() {
  return (
    <View accessibilityLabel="Loading your week" accessibilityRole="progressbar" style={styles.section}>
      {[dp(84), dp(84), dp(168)].map((height, index) => <Skeleton height={height} key={index} radius={radii.lg} />)}
    </View>
  );
}

/** The figure's direction as its 3D arrow: the green rise for a gain or nothing, the red fall for a loss. */
function arrowFor(value: string | null): Icon3DName {
  return value !== null && BigInt(value) < 0n ? 'trendDown' : 'trend';
}

function toneOf(value: string): Tone {
  const units = BigInt(value);
  return units > 0n ? 'up' : units < 0n ? 'down' : 'flat';
}

function toneInk(tone: Tone) {
  return tone === 'up' ? styles.up : tone === 'down' ? styles.down : null;
}

function driverLabel(driver: DigestDriver, metadata: TokenMetadataMap | undefined): string {
  if (driver.kind === 'phoenix') return 'Perps';
  if (driver.kind === 'fees') return 'Network fees';
  if (driver.kind === 'rent') return 'Account rent';
  if (driver.asset === NATIVE_MINT.toBase58()) return 'SOL';
  const config = readAppConfig();
  if (config.ok && driver.asset === config.value.perps.usdcMint) return 'USDC';
  if (config.ok && driver.asset === config.value.perps.usdtMint) return 'USDT';
  return metadata?.get(driver.asset)?.symbol ?? `Token ${driver.asset.slice(0, 4)}…`;
}

/** Exact decimal strings to dollars: `+$12.40`, `−$3.10`, `<$0.01` under a cent. Never a float. */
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
  headingLine: { minHeight: dp(32), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.xxs },
  // Poppins SemiBold 15, 16.9:1 on the page.
  heading: { ...typography.moodLabel, flexShrink: 0, color: colors.textPrimary },
  // The days on a white key on the page, its calendar object at the left, the dates in the primary ink.
  rangeKey: {
    flexShrink: 1,
    minWidth: 0,
    height: dp(30),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  rangeBox: { flexShrink: 1, alignSelf: 'center' },
  range: { ...typography.tileChip, color: colors.textPrimary },
  // A flat white card on the grey page, the 24 corner, as the token details' cards.
  card: { paddingVertical: spacing.md, paddingHorizontal: spacing.sm, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  split: { flexDirection: 'row', alignItems: 'stretch' },
  rule: { width: StyleSheet.hairlineWidth * 2, marginVertical: spacing.xxs, marginHorizontal: spacing.xs, backgroundColor: colors.border },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', gap: spacing.xxs },
  cellLabelLine: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xxs },
  cellLabelBox: { flexShrink: 1, alignSelf: 'center' },
  // The name in the secondary ink (5.9:1 on white); the figure Inter Bold 17, tabular, in the primary ink
  // (16.9:1) or its tone's (green 5.7:1, red 5.8:1).
  cellLabel: { ...typography.checkSection, color: colors.textSecondary, textAlign: 'center' },
  cellValue: { ...typography.assetValue, alignSelf: 'stretch', color: colors.textPrimary, textAlign: 'center' },
  up: { color: light.filterTone.green.ink },
  down: { color: colors.negative },
  // A quiet line under the figures, only when the net leaves something out (7.1:1 on the page).
  caveat: { ...typography.caption, paddingHorizontal: spacing.xxs, color: colors.textSecondary },
  group: { gap: spacing.xs, marginTop: spacing.sm },
  groupTitle: { ...typography.moodLabel, paddingHorizontal: spacing.xxs, color: colors.textPrimary },
  groupCard: { paddingHorizontal: spacing.md, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  row: { minHeight: dp(56), flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  mark: { width: MOVER_MARK, height: MOVER_MARK, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  // The name Poppins SemiBold 15 (16.9:1); the move Inter SemiBold 15 in its tone's ink.
  rowLabel: { ...typography.rowLabel, flex: 1, minWidth: 0, color: colors.textPrimary },
  rowValueBox: { flexShrink: 1, maxWidth: '50%', alignSelf: 'center' },
  rowValue: { ...typography.rowFigure, color: colors.textPrimary, textAlign: 'right' },
});
