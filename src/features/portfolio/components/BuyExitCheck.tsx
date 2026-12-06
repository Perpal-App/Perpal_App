import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeOut, LinearTransition, useReducedMotion, withTiming } from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { CoinGeckoBadge } from '@/components/brand/CoinGeckoBadge';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { useGoalCheck } from '@/features/goal-check/public';
import { buildSwapCheck, type SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';
import { colors, motion, spacing, typography } from '@/theme/tokens';

const ICON = 24;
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
  amount, exit, from, fromMarket, history, historySymbol, receive, sourceBalance, to, toMarket, usdcMint, usdtMint,
}: {
  readonly amount: bigint | null;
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
  if (rows.length === 0) return null;
  const motionProps = reduceMotion ? {} : { entering: rowEnter, exiting: ROW_EXIT, layout: SWAP_CHECK_LAYOUT };

  return (
    <Animated.View {...(reduceMotion ? {} : { entering: rowEnter, layout: SWAP_CHECK_LAYOUT })} style={styles.panel}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Trade check</Text>
        {hasSpotReference || history !== null ? <CoinGeckoBadge url={COINGECKO_ATTRIBUTION_URL} /> : null}
      </View>
      {rows.map((row) => <CheckRow key={row.label} motionProps={motionProps} row={row} />)}
    </Animated.View>
  );
}

function CheckRow({ motionProps, row }: { readonly motionProps: object; readonly row: SwapCheckRow }) {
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
          <Text style={[styles.value, row.tone === 'down' && styles.down]}>
            {row.value}
          </Text>
        </View>
        {row.detail === undefined ? null : <Text style={styles.detail}>{row.detail}</Text>}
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
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  // 13.51:1 on the panel.
  title: { ...typography.label, flexShrink: 1, color: colors.textPrimary },
  // The icon centres on the row's first line; a detail line runs under the label, not under the icon.
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowLine: {
    minHeight: ICON, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
    justifyContent: 'space-between', columnGap: spacing.xs, rowGap: spacing.xxs,
  },
  // 6.27:1 on the panel.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  value: { ...typography.label, flexShrink: 1, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  // 4.63:1 on the panel.
  down: { color: colors.negative },
  detail: { ...typography.caption, color: colors.textSecondary },
});
