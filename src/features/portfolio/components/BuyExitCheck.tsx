import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, useReducedMotion, withTiming } from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { useGoalCheck } from '@/features/goal-check/public';
import { DetailRows, type DetailRow } from '@/features/portfolio/components/cardForm/DetailRows';
import { QuoteTimer } from '@/features/portfolio/components/QuoteTimer';
import { buildSwapCheck, type SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { WALLET_SWAP_PLAN_TTL_MS } from '@/integrations/solana/walletStablecoinSwap';
import { showAppToast } from '@/storage/appToast';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';
import { colors, interfaceType, light, motion, spacing, typography } from '@/theme/tokens';

const ICON = 24;
const VALUE_PLACEHOLDER = 96;
const DETAIL_PLACEHOLDER = 150;
const FADE_VALUE = FadeIn.duration(motion.valueFadeMs);
const { swapCheck } = motion;
const EASE = Easing.out(Easing.cubic);

/** A row arriving: a fade while it rises a few points. On the UI thread, transform and opacity only. */
function rowEnter() {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: swapCheck.travel }] },
    animations: {
      opacity: withTiming(1, { duration: swapCheck.enterMs, easing: EASE }),
      transform: [{ translateY: withTiming(0, { duration: swapCheck.enterMs, easing: EASE }) }],
    },
  };
}
/** The panel and its neighbours easing to a new place when a row comes or goes. */
export const SWAP_CHECK_LAYOUT = LinearTransition.duration(swapCheck.layoutMs).easing(EASE);
const ROW_EXIT = FadeOut.duration(swapCheck.exitMs);

export function BuyExitCheck({
  amount, exit, from, fromMarket, history, historySymbol, exitPending, quotePending, receive, refreshAtMs, refreshing, sourceBalance, swapDetails, to, toMarket, usdcMint, usdtMint,
}: {
  readonly amount: bigint | null;
  readonly swapDetails: readonly DetailRow[];
  /** When the swap quote next refreshes, for the countdown; null while there is no quote. */
  readonly refreshAtMs: number | null;
  /** A new quote is being fetched. */
  readonly refreshing: boolean;
  /** A quote for a newly entered amount, and the swap-back quote, are on their way. */
  readonly quotePending: boolean;
  readonly exitPending: boolean;
  readonly exit: bigint | null;
  readonly from: SwapToken;
  readonly fromMarket: SwapTokenMarketContext | null;
  readonly history: GoalHistory | null;
  readonly historySymbol: string;
  readonly receive: bigint | null;
  readonly sourceBalance: bigint | null;
  readonly to: SwapToken;
  readonly toMarket: SwapTokenMarketContext | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
}) {
  const reduceMotion = useReducedMotion();
  const { plan } = useGoalCheck();
  const { rows, hasSpotReference } = buildSwapCheck({
    amount,
    exit,
    exitPending,
    quotePending,
    from,
    fromMarket,
    goal: plan === null ? null : { plan, sourceBalance },
    history: history === null ? null : { data: history, symbol: historySymbol },
    nowMs: Date.now(),
    receive,
    to,
    toMarket,
    usdcMint,
    usdtMint,
  });
  if (rows.length === 0 && swapDetails.length === 0) return null;
  const motionProps = reduceMotion ? {} : { entering: rowEnter, exiting: ROW_EXIT, layout: SWAP_CHECK_LAYOUT };

  return (
    <Animated.View {...(reduceMotion ? {} : { entering: rowEnter, layout: SWAP_CHECK_LAYOUT })} style={styles.panel}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Trade check</Text>
        {refreshAtMs === null && !refreshing ? null : (
          <QuoteTimer refreshAtMs={refreshAtMs} refreshing={refreshing} totalMs={WALLET_SWAP_PLAN_TTL_MS} />
        )}
      </View>
      {swapDetails.length > 0 ? <DetailRows rows={swapDetails} /> : null}
      <View style={styles.rows}>
        {rows.map((row) => <CheckRow key={row.label} motionProps={motionProps} row={row} reduceMotion={reduceMotion} />)}
      </View>
      {hasSpotReference || history !== null ? <PoweredByCoinGecko /> : null}
    </Animated.View>
  );
}

function PoweredByCoinGecko() {
  return (
    <Pressable
      accessibilityHint="Opens CoinGecko"
      accessibilityLabel="Market data by CoinGecko"
      accessibilityRole="link"
      hitSlop={spacing.sm}
      onPress={() => {
        void Linking.openURL(COINGECKO_ATTRIBUTION_URL).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open CoinGecko.' }));
      }}
      style={styles.credit}
    >
      <Text style={styles.creditText}>
        Market data by <Text style={styles.creditBrand}>CoinGecko</Text>
      </Text>
    </Pressable>
  );
}

function CheckRow({ motionProps, row, reduceMotion }: {
  readonly motionProps: object;
  readonly row: SwapCheckRow;
  readonly reduceMotion: boolean;
}) {
  return (
    <Animated.View
      {...motionProps}
      accessibilityLabel={[row.label, row.value, row.detail].filter(Boolean).join(', ')}
      accessible
      style={styles.row}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={row.icon} size={ICON} />
      </View>
      <View style={styles.rowText}>
        <View style={styles.rowLine}>
          <Text style={styles.label}>{row.label}</Text>
          {row.value === null ? (
            <View key="pending" style={styles.valueSlot}>
              <SkeletonText align="right" role="label" width={VALUE_PLACEHOLDER} />
            </View>
          ) : (
            <Animated.Text {...(reduceMotion ? {} : { entering: FADE_VALUE })} key="value" style={[styles.value, row.tone === 'down' && styles.down]}>
              {row.value}
            </Animated.Text>
          )}
        </View>
        {row.detail === undefined ? null : row.detail === null ? (
          <SkeletonText role="caption" width={DETAIL_PLACEHOLDER} />
        ) : (
          <Animated.Text {...(reduceMotion ? {} : { entering: FADE_VALUE })} style={styles.detail}>{row.detail}</Animated.Text>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // A pale grey panel in the card, 16 in, the inner 24 corner (concentric with the card).
  panel: {
    gap: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
    overflow: 'hidden',
  },
  // Tall enough for the timer pill, so the header does not grow when the first quote lands.
  header: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  // 13.51:1 on the panel.
  title: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
  // The panel's own rhythm, so wrapping the rows changes no spacing.
  rows: { gap: spacing.sm + 2 },
  // The icon centres on the row's first line; a detail line runs under the label, not under the icon.
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowLine: { minHeight: ICON, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  valueSlot: { flexShrink: 1 },
  // 6.27:1 on the panel.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  value: { ...typography.label, flexShrink: 1, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  // 4.63:1 on the panel.
  down: { color: colors.negative },
  detail: { ...interfaceType.footnote, color: colors.textSecondary },
  credit: { alignSelf: 'flex-start', paddingTop: spacing.xxs },
  creditText: { ...typography.caption, color: colors.textSecondary },
  creditBrand: { fontFamily: typography.buttonCompact.fontFamily, color: light.filterTone.green.ink },
});
