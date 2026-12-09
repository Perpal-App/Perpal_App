import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';

import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatDetailedUsd } from '@/domain/money/amount';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { listHoldings } from '@/features/portfolio/components/AssetList';
import { portfolioBreakdown, type BreakdownSlice } from '@/features/portfolio/components/portfolioBreakdown';
import { PortfolioDigestSection } from '@/features/portfolio/components/PortfolioDigestSection';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const RING = 224;
const STROKE = 20;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/**
 * The space between neighbouring slices along the ring. Each slice has round ends that reach half the
 * stroke past its dash, so the dash is shortened by a full stroke plus this gap: soft pill-shaped arcs that
 * never touch.
 */
const SLICE_GAP = 10;
const DOT = 12;
const USD_DECIMALS = 6;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * Portfolio analysis: where the balance is held, as a thick ring of soft, round-ended arcs, one per holding
 * (a wallet token, the Trading Account, the previous wallet), apart from each other on an open track, with
 * the total large in the middle. Under it, a plain legend: each holding's colour as a round dot, its name,
 * its value and its share.
 *
 * It opens the way iOS widgets do: the arcs grow round from the top on a soft spring that just overshoots
 * and settles (the gooey part), the total swells in from a little under its size, and the legend's rows
 * rise in one after another. Closing runs it back, quicker. Dash props of a few small SVG circles,
 * transform and opacity, all on the UI thread; still under reduce motion.
 */
export function PortfolioAnalysisPanel({ balances, closing = false, hidden = false }: {
  readonly balances: WalletBalances | null;
  /** The card is leaving: the chart winds back as it goes. */
  readonly closing?: boolean;
  readonly hidden?: boolean;
}) {
  const config = readAppConfig();
  const session = useTradingSession();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const main = usePhoenixPortfolio(apiOrigin, session.status === 'ready' ? session.mainWalletAddress : null);
  const legacyAddress = session.address !== session.mainWalletAddress ? session.address : null;
  const legacy = usePhoenixPortfolio(apiOrigin, session.status === 'ready' ? legacyAddress : null);
  const breakdown = useMemo(() => {
    const holdings = listHoldings(balances, main.snapshot, legacy.snapshot);
    return holdings === null ? null : portfolioBreakdown(holdings);
  }, [balances, legacy.snapshot, main.snapshot]);
  const progress = useOpenProgress(breakdown !== null && !closing);

  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>Portfolio analysis</Text>
      {hidden ? <Text style={styles.empty}>Balance hidden</Text> : (
        <PortfolioDigestSection active={!closing} metadata={balances?.tokenMetadata} />
      )}
      {hidden ? null : breakdown === null ? <Loading /> : (
        <>
          <Ring progress={progress} slices={breakdown.slices} total={breakdown.totalBaseUnits} />
          {breakdown.slices.length === 0 ? (
            <Text style={styles.empty}>No balance yet</Text>
          ) : (
            <View style={styles.legend}>
              {breakdown.slices.map((slice, index) => (
                <LegendRow index={index} key={slice.id} progress={progress} slice={slice} />
              ))}
            </View>
          )}
        </>
      )}
    </View>
  );
}

/**
 * 0 to 1 as the chart opens, on the soft open spring; back to 0, quicker and eased in, as the card closes.
 * Instant under reduce motion.
 */
function useOpenProgress(open: boolean): SharedValue<number> {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) {
      progress.set(open ? 1 : 0);
      return;
    }
    progress.set(open
      ? withSpring(1, motion.analysis.open)
      : withTiming(0, { duration: motion.analysis.closeMs, easing: Easing.in(Easing.cubic) }));
  }, [open, progress, reduceMotion]);
  return progress;
}

/** The ring: its faint track, the arcs growing round from the top, and the total in the middle. */
function Ring({ progress, slices, total }: {
  readonly progress: SharedValue<number>;
  readonly slices: readonly BreakdownSlice[];
  readonly total: bigint;
}) {
  let start = 0;
  const arcs = slices.map((slice) => {
    const length = (CIRCUMFERENCE * slice.shareBps) / 10_000;
    const arc = { slice, start, length };
    start += length;
    return arc;
  });
  const centre = useAnimatedStyle(() => ({
    opacity: Math.min(progress.get() * 1.6, 1),
    transform: [{ scale: 0.86 + 0.14 * progress.get() }],
  }));
  const spoken = formatDetailedUsd(amountFromBaseUnits(total, USD_DECIMALS));
  return (
    <View accessibilityLabel={`Total ${spoken}`} accessible style={styles.ring}>
      <Svg height={RING} width={RING}>
        <Circle cx={RING / 2} cy={RING / 2} fill="none" r={RADIUS} stroke={light.analysisTrack} strokeWidth={STROKE} />
        {/* From twelve o'clock, clockwise; each arc centred in its share, so the gaps sit between them. */}
        <G origin={`${RING / 2}, ${RING / 2}`} rotation={-90}>
          {arcs.map(({ slice, start: from, length }) => (
            <Arc color={slice.color} key={slice.id} length={length} progress={progress} single={arcs.length === 1} start={from} />
          ))}
        </G>
      </Svg>
      <Animated.View pointerEvents="none" style={[styles.centre, centre]}>
        <Text style={styles.total}>{compactUsd(total)}</Text>
      </Animated.View>
    </View>
  );
}

/** One arc: a round-ended dash of the ring, inset by the gap, growing to its length with `progress`. */
function Arc({ color, length, progress, single, start }: {
  readonly color: string;
  readonly length: number;
  readonly progress: SharedValue<number>;
  readonly single: boolean;
  readonly start: number;
}) {
  // A lone holding fills the ring; otherwise each arc gives up a stroke and a gap so its round ends clear
  // its neighbours. A sliver too small for that is drawn as one round dot at its place.
  const inset = single ? 0 : STROKE + SLICE_GAP;
  const visible = single ? length : Math.max(length - inset, 0.01);
  const offset = single ? 0 : Math.min(inset / 2, length / 2);
  const props = useAnimatedProps(() => {
    const amount = Math.max(progress.get(), 0);
    return {
      strokeDasharray: [visible * amount, CIRCUMFERENCE],
      strokeDashoffset: -(start + offset) * Math.min(amount, 1),
      strokeOpacity: Math.min(amount * 3, 1),
    };
  });
  return (
    <AnimatedCircle
      animatedProps={props}
      cx={RING / 2}
      cy={RING / 2}
      fill="none"
      r={RADIUS}
      stroke={color}
      strokeLinecap={single ? 'butt' : 'round'}
      strokeWidth={STROKE}
    />
  );
}

/** One legend row: the arc's colour as a round dot, the holding's name, its value, and its share. */
function LegendRow({ index, progress, slice }: {
  readonly index: number;
  readonly progress: SharedValue<number>;
  readonly slice: BreakdownSlice;
}) {
  const reduceMotion = useReducedMotion();
  const share = `${(slice.shareBps / 100).toFixed(slice.shareBps < 1_000 ? 1 : 0)}%`;
  const value = formatDetailedUsd(amountFromBaseUnits(slice.usdBaseUnits, USD_DECIMALS));
  // Each row rises in a beat after the one above as the chart opens, and sinks with it as it closes.
  const rise = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) return;
    rise.set(withDelay(index * motion.analysis.rowStaggerMs, withSpring(1, motion.analysis.row)));
  }, [index, reduceMotion, rise]);
  const style = useAnimatedStyle(() => {
    const shown = Math.min(rise.get(), Math.max(progress.get(), 0) * 1.4, 1);
    return {
      opacity: shown,
      transform: [{ translateY: (1 - Math.min(rise.get(), 1)) * motion.analysis.rowRise }],
    };
  });
  return (
    <Animated.View accessibilityLabel={`${slice.label}, ${slice.detail}, ${share}, ${value}`} accessible style={[styles.row, style]}>
      <View style={[styles.dot, { backgroundColor: slice.color }]} />
      <Text style={styles.label}>
        {slice.label}
        <Text style={styles.detail}>{`  ${slice.detail}`}</Text>
      </Text>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.share}>{share}</Text>
    </Animated.View>
  );
}

/** The panel's shape while the balances load: the faint ring and three placeholder rows. */
function Loading() {
  return (
    <View accessibilityLabel="Loading analysis" accessibilityRole="progressbar" style={styles.loading}>
      <View style={styles.ring}>
        <Svg height={RING} width={RING}>
          <Circle cx={RING / 2} cy={RING / 2} fill="none" r={RADIUS} stroke={light.analysisTrack} strokeWidth={STROKE} />
        </Svg>
        <View style={styles.centre}>
          <SkeletonText metrics={typography.analysisTotal} width={110} />
        </View>
      </View>
      <View style={styles.legend}>
        {[0, 1, 2].map((key) => (
          <View key={key} style={styles.row}>
            <Skeleton height={DOT} radius={radii.pill} width={DOT} />
            <View style={styles.labelSlot}>
              <SkeletonText metrics={typography.rowFigure} width={96} />
            </View>
            <SkeletonText align="right" metrics={typography.rowFigure} width={44} />
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * The total for the ring's centre, short enough to sit inside it at display size: cents under a thousand
 * (`$0.87`, `$532.10`), then `$32.4K`, `$1.2M`. The exact figure is the element's spoken label.
 */
function compactUsd(baseUnits: bigint): string {
  const cents = Number(baseUnits / 10_000n);
  const dollars = cents / 100;
  if (dollars < 1_000) return `$${dollars.toFixed(2)}`;
  const [value, unit] = dollars < 1_000_000 ? [dollars / 1_000, 'K'] : [dollars / 1_000_000, 'M'];
  return `$${value >= 100 ? value.toFixed(0) : value.toFixed(1)}${unit}`;
}

const styles = StyleSheet.create({
  panel: { gap: spacing.xl },
  // Poppins Bold 20, 16.9:1 on the white card.
  title: { ...typography.navTitle, color: colors.textPrimary },
  loading: { gap: spacing.xl },
  ring: { alignSelf: 'center', width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  centre: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // The display figure: Inter Bold, tabular, pulled in a little, 16.9:1.
  total: { ...typography.analysisTotal, color: colors.textPrimary },
  empty: { ...typography.bodyCompact, textAlign: 'center', color: colors.textSecondary },
  // A plain legend straight on the card: one row per holding, even spacing, no rules.
  legend: { gap: spacing.xxs },
  row: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  labelSlot: { flex: 1 },
  // Inter SemiBold 15 for the name, 16.9:1; where it is held in Inter Medium 14 secondary, 7.9:1.
  label: { ...typography.rowFigure, flex: 1, minWidth: 0, color: colors.textPrimary },
  detail: { ...typography.assetDetail, color: colors.textSecondary },
  // The value in the secondary ink, the share in full ink: both tabular, right-aligned.
  value: { ...typography.assetAmount, color: colors.textSecondary, textAlign: 'right' },
  share: { ...typography.rowFigure, minWidth: 48, color: colors.textPrimary, textAlign: 'right' },
});
