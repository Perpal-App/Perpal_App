import * as Haptics from 'expo-haptics';
import { useIsFocused, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { EyeIcon } from '@/assets/svg/EyeIcon';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { Skeleton } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { riseEntering } from '@/components/motion/riseEntering';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { AnalysisPerformance } from '@/features/portfolio/components/AnalysisPerformance';
import { listHoldings } from '@/features/portfolio/components/AssetList';
import { portfolioBreakdown, type BreakdownSlice } from '@/features/portfolio/components/portfolioBreakdown';
import { PortfolioRing, RingPlaceholder, shareText, useRingProgress } from '@/features/portfolio/components/PortfolioRing';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { usePortfolioDigest } from '@/features/portfolio/hooks/usePortfolioDigest';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import type { DigestDriver } from '@/integrations/solana/portfolioDigestProtocol';
import { openActionCard } from '@/storage/actionCard';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const KEY = dp(40);
const KEY_SLOP = Math.max(0, (layout.minTouchTarget - KEY) / 2);
const MARK = dp(36);
const DOT = dp(12);
const USD_DECIMALS = 6;
const CAP = textCap(1.15);
/** Rows draw by now even if the navigator never reports the push landing (reduced motion, Android). */
const READY_FALLBACK_MS = 360;

/**
 * Portfolio analysis, on its own screen (it was a card): where the balance is held, as the ring with the
 * total in its middle, and under it every holding as a row that, tapped, brings its arc forward and puts
 * its figure in the ring; then the last week's money in and out, net move, perps and what moved it.
 *
 * Pushed with the app's forward zoom (`ScreenEnter`) and taken back the same way. Only the header and the
 * placeholders draw during the push; the ring grows and the rows rise once it has landed, so the push holds
 * its frames. Hidden balances stay hidden here (the eye toggles them); an empty account gets one clear next
 * step instead of an empty ring.
 */
export function PortfolioAnalysisScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ hidden?: string }>();
  const [hidden, setHidden] = useState(params.hidden === '1');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const fallback = setTimeout(() => setReady(true), READY_FALLBACK_MS);
    const unsubscribe = navigation.addListener('transitionEnd' as 'focus', () => setReady(true));
    return () => {
      clearTimeout(fallback);
      unsubscribe();
    };
  }, [navigation]);
  const config = readAppConfig();
  const session = useTradingSession();
  const mainWallet = useWalletProvisioning();
  const sessionReady = session.status === 'ready';
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const main = usePhoenixPortfolio(apiOrigin, sessionReady ? session.mainWalletAddress : null);
  const legacy = usePhoenixPortfolio(apiOrigin, sessionReady && session.address !== session.mainWalletAddress ? session.address : null);
  const wallet = useWalletBalances({
    tradingAddress: sessionReady ? session.address : null,
    mainAddress: mainWallet.address,
    signer: sessionReady ? session.signer : null,
    watchMainWallet: focused,
  });
  const breakdown = useMemo(() => {
    const holdings = listHoldings(wallet.balances, main.snapshot, legacy.snapshot);
    return holdings === null ? null : portfolioBreakdown(holdings);
  }, [legacy.snapshot, main.snapshot, wallet.balances]);
  const digest = usePortfolioDigest(focused);
  const progress = useRingProgress(ready && breakdown !== null);
  const [focus, setFocus] = useState<string | null>(null);
  const slices = breakdown?.slices ?? [];
  // A mover's logo: the one its holding row shows (slices are keyed `wallet:<mint>`), else the wallet's metadata.
  const tokenMetadata = wallet.balances?.tokenMetadata;
  const logoFor = useCallback((mint: string) => slices.find((slice) => slice.id.endsWith(`:${mint}`))?.logoUrl
    ?? tokenMetadata?.get(mint)?.imageUrl ?? null, [slices, tokenMetadata]);
  const focusIndex = focus === null ? -1 : slices.findIndex((slice) => slice.id === focus);
  const choose = useCallback((id: string) => {
    if (Platform.OS === 'ios') void Haptics.selectionAsync();
    setFocus((current) => (current === id ? null : id));
  }, []);
  const deposit = () => {
    router.back();
    openActionCard('receive');
  };
  const openDriver = (driver: DigestDriver) => {
    if (driver.kind === 'spot' && isSwapMint(driver.asset)) {
      router.push({ pathname: '/token/[mint]', params: { mint: driver.asset } });
      return;
    }
    const report = digest.report;
    router.push({ pathname: '/history', params: {
      ...(driver.kind === 'phoenix' ? { filter: 'trade' } : {}),
      ...(report === null ? {} : { from: String(report.startAtMs), to: String(report.endAtMs) }),
    } });
  };

  return (
    <AppScreen contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <HeaderKey label="Back" onPress={() => router.back()}>
          <Svg height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
            <Path d="M14.5 5 7.5 12l7 7" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
          </Svg>
        </HeaderKey>
        <FitText accessibilityRole="header" containerStyle={styles.titleBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.title}>
          Analysis
        </FitText>
        <HeaderKey label={hidden ? 'Show balances' : 'Hide balances'} onPress={() => setHidden((value) => !value)}>
          <EyeIcon color={colors.textPrimary} hidden={hidden} size={dp(18)} />
        </HeaderKey>
      </View>
      {breakdown === null || !ready ? (
        <>
          <RingPlaceholder />
          <HoldingsPlaceholder />
        </>
      ) : (
        <>
          <PortfolioRing focus={focusIndex === -1 ? null : focusIndex} hidden={hidden} progress={progress} slices={slices} total={breakdown.totalBaseUnits} />
          {slices.length === 0 ? (
            <View style={styles.emptyCard}>
              <EmptyResult
                action={{ label: 'Deposit', onPress: deposit }}
                hint="Deposit or swap into your wallet to see where your balance is held."
                icon="noMoney"
                title="Nothing to analyse yet"
              />
            </View>
          ) : (
            <View style={styles.group}>
              <Text accessibilityRole="header" maxFontSizeMultiplier={CAP} style={styles.groupTitle}>Holdings</Text>
              <View style={styles.groupCard}>
                {slices.map((slice, index) => (
                  <HoldingRow
                    chosen={slice.id === focus}
                    first={index === 0}
                    hidden={hidden}
                    index={index}
                    key={slice.id}
                    onPress={choose}
                    slice={slice}
                  />
                ))}
              </View>
            </View>
          )}
        </>
      )}
      {ready ? (
        <AnalysisPerformance
          hidden={hidden}
          loading={digest.loading}
          logoFor={logoFor}
          metadata={wallet.balances?.tokenMetadata}
          onOpenDriver={openDriver}
          report={digest.report}
        />
      ) : null}
    </AppScreen>
  );
}

function HeaderKey({ children, label, onPress }: { readonly children: ReactNode; readonly label: string; readonly onPress: () => void }) {
  return (
    <PressableScale accessibilityLabel={label} accessibilityRole="button" hitSlop={KEY_SLOP} onPress={onPress} pressedScale={0.9} style={styles.key}>
      {children}
    </PressableScale>
  );
}

/**
 * One holding: its mark with the arc's colour as a dot on it, its name over where it is held, its value
 * and its share. Tapping it brings its arc forward in the ring (a state-layer fill while chosen); tapping
 * again lets it go. Rises in a beat after the row above as the screen lands.
 */
const HoldingRow = memo(function HoldingRow({ chosen, first, hidden, index, onPress, slice }: {
  readonly chosen: boolean;
  readonly first: boolean;
  readonly hidden: boolean;
  readonly index: number;
  readonly onPress: (id: string) => void;
  readonly slice: BreakdownSlice;
}) {
  const share = shareText(slice.shareBps);
  const value = hidden ? '••••' : formatDetailedUsd(amountFromBaseUnits(slice.usdBaseUnits, USD_DECIMALS));
  return (
    <Animated.View entering={riseEntering(index * motion.analysis.rowStaggerMs)}>
      {first ? null : <View style={styles.divider} />}
      <PressableScale
        accessibilityLabel={`${slice.label}, ${slice.detail}, ${value}, ${share}`}
        accessibilityRole="button"
        accessibilityState={{ selected: chosen }}
        onPress={() => onPress(slice.id)}
        pressedScale={0.98}
        style={[styles.row, chosen && styles.rowChosen]}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.mark}>
          {slice.logoUrl === null ? <Icon3D name={markFor(slice)} size={MARK} /> : <TokenLogo size={MARK} url={slice.logoUrl} />}
          <View style={[styles.dot, { backgroundColor: slice.color }]} />
        </View>
        <View style={styles.rowText}>
          <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.rowLabel}>{slice.label}</Text>
          <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.rowDetail}>{slice.detail}</Text>
        </View>
        <View style={styles.rowFigures}>
          <FitText containerStyle={styles.figureBox} maxFontSizeMultiplier={CAP} minScale={0.75} style={styles.rowValue}>{value}</FitText>
          <FitText containerStyle={styles.figureBox} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.rowShare}>{share}</FitText>
        </View>
      </PressableScale>
    </Animated.View>
  );
});

function markFor(slice: BreakdownSlice): Icon3DName {
  if (slice.id === 'other') return 'coins';
  return slice.label === 'Trading Account' || slice.label === 'Previous trading' ? 'tradingAccount' : 'coins';
}

/** The holdings card's shape while the balances load. */
function HoldingsPlaceholder() {
  return (
    <View accessibilityLabel="Loading holdings" accessibilityRole="progressbar" style={styles.group}>
      <Skeleton height={dp(18)} radius={radii.sm} width={dp(80)} />
      <Skeleton height={dp(64) * 3} radius={radii.lg} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPaddingDense,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.xl,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // Round grey keys on the page, as History's back key.
  key: { width: KEY, height: KEY, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill, backgroundColor: colors.surfaceElevated },
  titleBox: { flex: 1, minWidth: 0, alignSelf: 'center' },
  // Poppins Bold 24, 16.9:1 on the page.
  title: { ...typography.cardHeading, color: colors.textPrimary },
  emptyCard: { minHeight: dp(240), paddingVertical: spacing.lg, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  group: { gap: spacing.xs },
  groupTitle: { ...typography.moodLabel, paddingHorizontal: spacing.xxs, color: colors.textPrimary },
  groupCard: { padding: spacing.xxs, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: spacing.sm, backgroundColor: colors.border },
  row: {
    minHeight: dp(64),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radii.lg - spacing.xxs,
    borderCurve: 'continuous',
  },
  // The chosen holding: the brand violet's 12% state layer, no border (labels hold 15:1 or more on it).
  rowChosen: { backgroundColor: light.tabPressedFill },
  mark: { width: MARK, height: MARK, flexShrink: 0 },
  // The arc's colour on a white ring at the mark's lower right, tying the row to its arc.
  dot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: dp(2),
    borderColor: light.sheet,
  },
  rowText: { flex: 1, minWidth: 0, gap: dp(2) },
  // The name Poppins SemiBold 15 (16.9:1); where it is held Inter Medium 14 in the secondary ink (7.9:1).
  rowLabel: { ...typography.rowLabel, color: colors.textPrimary },
  rowDetail: { ...typography.assetDetail, color: colors.textSecondary },
  rowFigures: { flexShrink: 1, maxWidth: '45%', alignItems: 'flex-end', gap: dp(2) },
  figureBox: { alignSelf: 'stretch' },
  // The value Inter SemiBold 15 (16.9:1), the share under it in the secondary ink; both tabular, right-aligned.
  rowValue: { ...typography.rowFigure, color: colors.textPrimary, textAlign: 'right' },
  rowShare: { ...typography.assetAmount, color: colors.textSecondary, textAlign: 'right' },
});
