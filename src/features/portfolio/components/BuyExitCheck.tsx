import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useState, type ReactNode } from 'react';
import Animated, { Easing, FadeIn, FadeOut, useReducedMotion, withTiming } from 'react-native-reanimated';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { ACTION_CARD_INNER_RADIUS, CARD_RESIZE } from '@/components/ui/ActionCard';
import { QuoteTimer } from '@/features/portfolio/components/QuoteTimer';
import { buildSwapCheck, type SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { showAppToast } from '@/storage/appToast';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';
import { WALLET_SWAP_PLAN_TTL_MS } from '@/integrations/solana/walletStablecoinSwap';
import { colors, interfaceType, layout, light, motion, spacing, typography } from '@/theme/tokens';

const ICON = 24;
const FOOTER_HEIGHT = 28;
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
// The card's own resize curve: the panel, its rows, and the button under it glide with the card's edge.
export const SWAP_CHECK_LAYOUT = CARD_RESIZE;
const ROW_EXIT = FadeOut.duration(swapCheck.exitMs);
const DETAIL_EXIT = FadeOut.duration(swapCheck.exitMs);

export function BuyExitCheck({
  amount, exit, from, fromMarket, history, historyPending, historySymbol, marketPending, exitUnavailable, quoteExpected, receive, refreshAtMs, refreshing, sourceFee, to, toMarket, usdcMint, usdtMint, details, warning,
}: {
  readonly amount: bigint | null;
  /** When the swap quote next refreshes, for the countdown; null while there is no quote. */
  readonly refreshAtMs: number | null;
  /** A new quote is being fetched. */
  readonly refreshing: boolean;
  /** A quote is on its way or showing (see `buildSwapCheck`), and whether the swap-back quote failed. */
  readonly quoteExpected: boolean;
  readonly exitUnavailable: boolean;
  readonly exit: bigint | null;
  readonly from: SwapToken;
  readonly fromMarket: SwapTokenMarketContext | null;
  readonly history: GoalHistory | null;
  /** History and market prices are on their first read: their rows hold their place meanwhile. */
  readonly historyPending: boolean;
  readonly marketPending: boolean;
  readonly historySymbol: string;
  readonly receive: bigint | null;
  /** Round-trip network fees in the source token, only when it is SOL (see `buildSwapCheck`). */
  readonly sourceFee: bigint | null;
  readonly to: SwapToken;
  readonly toMarket: SwapTokenMarketContext | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
  readonly details: ReactNode;
  readonly warning: string | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const reduceMotion = useReducedMotion();
  const { rows, hasSpotReference } = buildSwapCheck({
    amount,
    exit,
    exitUnavailable,
    quoteExpected,
    from,
    fromMarket,
    history: history === null ? null : { data: history, symbol: historySymbol },
    historyPending: historyPending ? { symbol: historySymbol } : null,
    marketPending,
    nowMs: Date.now(),
    receive,
    sourceFee,
    to,
    toMarket,
    usdcMint,
    usdtMint,
  });
  const motionProps = reduceMotion ? {} : { entering: rowEnter, exiting: ROW_EXIT, layout: SWAP_CHECK_LAYOUT };
  const exitRow = rows.find((row) => row.id === 'back' && row.value !== null);
  const otherRows = rows.filter((row) => row.id !== 'back');

  return (
    <Animated.View {...(reduceMotion ? {} : { entering: rowEnter, layout: SWAP_CHECK_LAYOUT })} style={styles.panel}>
      {warning === null ? null : <Text style={styles.label}>{warning}</Text>}
      {exitRow === undefined ? null : (
        <CheckRow motionProps={motionProps} reduceMotion={reduceMotion}
          row={{ id: exitRow.id, label: exitRow.label, icon: exitRow.icon, value: exitRow.value, detail: 'Before network fees' }} />
      )}
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
          style={styles.toggle}
        >
          <Text style={styles.toggleLabel}>{expanded ? 'Hide details' : 'Details'}</Text>
        </Pressable>
        {refreshAtMs === null && !refreshing ? null : (
          <QuoteTimer refreshAtMs={refreshAtMs} refreshing={refreshing} totalMs={WALLET_SWAP_PLAN_TTL_MS} />
        )}
      </View>
      {expanded ? (
        <View style={styles.rows}>
          {details}
          {otherRows.map((row) => <CheckRow key={row.id} motionProps={motionProps} row={row} reduceMotion={reduceMotion} />)}
          {hasSpotReference || history !== null || warning !== null || details != null ? <PoweredByCoinGecko /> : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

function PoweredByCoinGecko() {
  return (
    <Pressable
      accessibilityHint="Opens CoinGecko"
      accessibilityLabel="Powered by CoinGecko"
      accessibilityRole="link"
      hitSlop={spacing.sm}
      onPress={() => {
        void Linking.openURL(COINGECKO_ATTRIBUTION_URL).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open CoinGecko.' }));
      }}
      style={styles.credit}
    >
      <Text style={styles.creditText}>
        Powered by <Text style={styles.creditBrand}>CoinGecko</Text>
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
          <Text numberOfLines={1} style={styles.label}>{row.label}</Text>
          {row.value === null ? (
            <View key="pending" style={styles.valueSlot}>
              <SkeletonText align="right" role="label" width={VALUE_PLACEHOLDER} />
            </View>
          ) : (
            <Animated.Text {...(reduceMotion ? {} : { entering: FADE_VALUE })} key="value" numberOfLines={1} style={[styles.value, row.tone === 'down' && styles.down]}>
              {row.value}
            </Animated.Text>
          )}
        </View>
        {/* A detail line that goes (the swap settled, the amount cleared) fades out while its row
            shrinks round it on the card's curve, instead of vanishing a frame before the row moves. */}
        {row.detail === undefined ? null : row.detail === null ? (
          <Animated.View {...(reduceMotion ? {} : { exiting: DETAIL_EXIT })} key="detail-pending">
            <SkeletonText role="caption" width={DETAIL_PLACEHOLDER} />
          </Animated.View>
        ) : (
          <Animated.Text
            {...(reduceMotion ? {} : { entering: FADE_VALUE, exiting: DETAIL_EXIT })}
            key="detail"
            style={[styles.detail, row.detailTone === 'up' && styles.detailUp, row.detailTone === 'down' && styles.down]}
          >
            {row.detail}
          </Animated.Text>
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
  // Tall enough for the timer pill, so the line does not grow when the countdown appears.
  footer: { minHeight: FOOTER_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  toggle: { minHeight: layout.minTouchTarget, minWidth: layout.minTouchTarget, justifyContent: 'center' },
  toggleLabel: { ...typography.bodyCompact, color: light.link },
  // The panel's own rhythm, so wrapping the rows changes no spacing.
  rows: { gap: spacing.sm + 2 },
  // The icon centres on the row's first line; a detail line runs under the label, not under the icon.
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  // One line, always: a refreshed figure a digit longer must never wrap the value under its label and
  // change the row's height. The label gives way (it ends in an ellipsis), the figure never does.
  rowLine: { minHeight: ICON, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  valueSlot: { flexShrink: 1 },
  // 6.27:1 on the panel.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  value: { ...typography.label, flexShrink: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  // 4.63:1 on the panel.
  down: { color: colors.negative },
  detail: { ...interfaceType.footnote, color: colors.textSecondary },
  // A gain in the green chip ink on the panel (4.57:1); a loss takes `down`, the loss ink (4.63:1).
  detailUp: { color: light.filterTone.green.ink },
  credit: { flexShrink: 1 },
  creditText: { ...typography.caption, color: colors.textSecondary },
  // CoinGecko's parrot green, semibold, as the user asked (1.86:1 on the panel: the grey "Powered by"
  // carries the meaning alongside it).
  creditBrand: { fontFamily: typography.buttonCompact.fontFamily, color: light.coingecko.parrot },
});
