import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useState, type ReactNode } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Collapsible } from '@/components/motion/Collapsible';
import { MorphView } from '@/components/motion/MorphView';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ACTION_CARD_INNER_RADIUS, CARD_RESIZE } from '@/components/ui/ActionCard';
import { PressableScale } from '@/components/ui/PressableScale';
import { QuoteTimer } from '@/features/portfolio/components/QuoteTimer';
import { CheckGrid, CheckRow, CheckSection } from '@/features/portfolio/components/SwapCheckRowView';
import { buildSwapCheck, type SwapCheckRow } from '@/features/portfolio/components/swapCheckRows';
import { useSteadyCheckRows } from '@/features/portfolio/hooks/useSteadyCheckRows';
import { showAppToast } from '@/storage/appToast';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { WALLET_SWAP_PLAN_TTL_MS } from '@/integrations/solana/walletStablecoinSwap';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const FOOTER_HEIGHT = dp(32);
const TURN = { duration: motion.cardResize.ms, easing: Easing.bezier(...motion.cardResize.curve) };
const QUOTE_ROW_IDS = new Set(['minimum', 'fee', 'rent', 'back']);
/** The panel's frame glides on the card's own resize curve, so the panel and the card's edge move together. */
export const SWAP_CHECK_LAYOUT = CARD_RESIZE;

/**
 * The swap card's check: a Details key and the quote's countdown, and under it, folded until asked for,
 * two titled groups. `Quote` shows the minimum received, extra costs, and the swap-back estimate.
 * `About <token>` shows market history, liquidity, holder concentration, and token risks.
 *
 * Built to hold still. Every section stays mounted and folds open or shut on the card's curve
 * (`Collapsible`), so nothing pops in while its neighbours move; rows keep their last figure through a
 * quote refresh (`useSteadyCheckRows`), so a refresh changes figures in place and never the panel's
 * height; and no row carries its own entering, exiting, or layout animation to fight the fold.
 */
export function BuyExitCheck({
  amount, quoteRows, tokenChecks, exit, from, history, historyPending, historySymbol,
  exitUnavailable, quoteExpected, receive, refreshAtMs, refreshing, toMint, warning,
}: {
  readonly amount: bigint | null;
  /** The minimum received and any extra costs from the prepared quote. */
  readonly quoteRows: readonly SwapCheckRow[];
  readonly tokenChecks: readonly SwapCheckRow[];
  /** When the swap quote next refreshes, for the countdown; null while there is no quote. */
  readonly refreshAtMs: number | null;
  /** A new quote is being fetched. */
  readonly refreshing: boolean;
  /** A quote is on its way or showing (see `buildSwapCheck`), and whether the swap-back quote failed. */
  readonly quoteExpected: boolean;
  readonly exitUnavailable: boolean;
  readonly exit: bigint | null;
  readonly from: SwapToken;
  readonly history: GoalHistory | null;
  readonly historyPending: boolean;
  readonly historySymbol: string;
  readonly receive: bigint | null;
  readonly toMint: string;
  readonly warning: string | null;
}) {
  const reduceMotion = useReducedMotion();
  const rows = buildSwapCheck({
    amount,
    exit,
    exitUnavailable,
    quoteExpected,
    from,
    history,
    historyPending,
    receive,
  });
  const steady = useSteadyCheckRows([...quoteRows, ...rows, ...tokenChecks], `${from.mint}>${toMint}:${amount ?? ''}`, refreshing);
  const quote = steady.filter((row) => QUOTE_ROW_IDS.has(row.id));
  const about = steady.filter((row) => !QUOTE_ROW_IDS.has(row.id));
  const shownWarning = useRetainedValue(warning);
  const credited = history !== null || warning !== null || tokenChecks.length > 0;

  return (
    <Animated.View {...(reduceMotion ? {} : { layout: SWAP_CHECK_LAYOUT })} style={styles.panel}>
      <Collapsible collapsed={warning === null} spaceAfter={spacing.xs}>
        <Text {...FIT} style={styles.label}>{shownWarning}</Text>
      </Collapsible>
      <DetailsFold
        trailing={refreshAtMs === null && !refreshing ? null : (
          <QuoteTimer refreshAtMs={refreshAtMs} refreshing={refreshing} totalMs={WALLET_SWAP_PLAN_TTL_MS} />
        )}
      >
        <View style={styles.details}>
          {quote.length === 0 ? null : (
            <CheckSection title="Quote">
              {quote.map((row) => <CheckRow key={row.id} reduceMotion={reduceMotion} row={row} />)}
            </CheckSection>
          )}
          {about.length === 0 ? null : (
            <CheckSection title={`About ${historySymbol}`} variant="grid">
              <CheckGrid reduceMotion={reduceMotion} rows={about} />
            </CheckSection>
          )}
          {credited ? <PoweredByCoinGecko /> : null}
        </View>
      </DetailsFold>
    </Animated.View>
  );
}

const FIT = { numberOfLines: 1 } as const;

/**
 * The Details key, its row, and the fold under it, owning the open state themselves. Opening or closing
 * re-renders only this: the details are passed in as `children`, an element made by the panel, so React
 * keeps them as they are, and the countdown (`trailing`) likewise. The fold, the chevron and the card's
 * edge all move on the card curve (`motion.cardResize`), and the details fade across the fold (`fold`).
 */
function DetailsFold({ children, trailing }: { readonly children: ReactNode; readonly trailing: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <MorphView style={styles.footer}>
        <DetailsToggle expanded={expanded} onPress={() => setExpanded((current) => !current)} />
        {trailing}
      </MorphView>
      <Collapsible collapsed={!expanded} fade="fold">{children}</Collapsible>
    </>
  );
}

/**
 * The panel's details key: a flat white pill on the grey panel, `Details` and a chevron that turns as the
 * details open, on the UI thread and on the same curve as the fold, so the two finish together. It stays
 * white when pressed (no dimming flash) and gives the app's gentle press scale instead.
 */
function DetailsToggle({ expanded, onPress }: { readonly expanded: boolean; readonly onPress: () => void }) {
  const reduceMotion = useReducedMotion();
  const turn = useSharedValue(expanded ? 1 : 0);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 180}deg` }] }));
  return (
    <PressableScale
      accessibilityLabel="Details"
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      hitSlop={6}
      onPress={() => {
        const next = expanded ? 0 : 1;
        turn.set(reduceMotion ? next : withTiming(next, TURN));
        onPress();
      }}
      pressedScale={0.96}
      style={styles.toggle}
    >
      <Text style={styles.toggleLabel}>Details</Text>
      <Animated.View style={chevron}>
        <Ionicons color={colors.textPrimary} name="chevron-down" size={dp(14)} />
      </Animated.View>
    </PressableScale>
  );
}
function PoweredByCoinGecko() {
  return (
    <Pressable
      accessibilityHint="Opens CoinGecko"
      accessibilityLabel="Powered by CoinGecko"
      accessibilityRole="link"
      hitSlop={spacing.xs}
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

const styles = StyleSheet.create({
  // A pale grey panel in the card, 12 in all round, the inner 24 corner (concentric with the card). No
  // column gap: each fold carries its own space, so a shut fold takes none.
  panel: {
    padding: spacing.sm,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
    overflow: 'hidden',
  },
  // As tall as the Details pill, so the line does not grow when the countdown appears.
  footer: { minHeight: FOOTER_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  // A flat white pill on the grey panel, 32 tall (44 to touch with its slop), the label and chevron in
  // the primary ink (16.9:1 on white).
  toggle: {
    minHeight: FOOTER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  toggleLabel: { ...typography.chipLabel, color: colors.textPrimary },
  // 12 under the Details line, 16 between the groups and the credit.
  details: { paddingTop: spacing.sm, gap: spacing.md },
  // 6.27:1 on the panel.
  label: { ...typography.bodyCompact, color: colors.textSecondary },
  // On the groups' content edge, like the section names.
  credit: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm },
  creditText: { ...typography.caption, color: colors.textSecondary },
  // CoinGecko's parrot green, semibold, as the user asked (1.86:1 on the panel: the grey "Powered by"
  // carries the meaning alongside it).
  creditBrand: { fontFamily: typography.buttonCompact.fontFamily, color: light.coingecko.parrot },
});
