import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { EyeIcon } from '@/assets/svg/EyeIcon';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { GOOEY_PRESS_EFFECT, PressableScale } from '@/components/ui/PressableScale';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BalanceFigure } from '@/features/portfolio/components/BalanceFigure';
import { DollarBrickBand } from '@/features/portfolio/components/DollarBrickBand';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

/** Icons in the compact pills: 20, beside a 15pt label on a 44 face, as on the home card. */
const ACTION_ICON_SIZE = 20;
const EYE_SIZE = 18;
/** The eye's raised key, and its lip. */
const EYE_KEY = 36;
const EYE_KEY_LIP = 2;
/**
 * Where the balance and the buttons sit, from the layout's own numbers (not measured, so the first frame
 * is right), for the frosted blur behind them: the face's top padding, the figure's line and its top
 * inset, the gap, and the compact raised buttons (a 44 face on a 4 lip).
 */
const FIGURE_HEIGHT = spacing.xs + (typography.balanceRounded.lineHeight ?? 50);
const WALL_FOCUS = {
  figureTop: spacing.xl,
  figureHeight: FIGURE_HEIGHT,
  buttonsTop: spacing.xl + FIGURE_HEIGHT + spacing.lg,
  buttonsHeight: 2 * 48 + spacing.sm,
} as const;
/** Brings the eye's 18pt glyph up to a 44pt target. */
const EYE_HIT_SLOP = 4;
const PENDING_WIDTH = 168;
/** The card's dropped side: thin, so it reads as an edge, not as the card lifting off the page. */
const CARD_LIP = 3;
/**
 * Combined portfolio balance and the Deposit, Send, and Transfer actions.
 */
export function PortfolioSummaryCard({
  balances,
  legacyPortfolio,
  onTransfer,
  portfolio,
  transferPending,
}: {
  readonly balances: WalletBalances | null;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null;
  readonly onTransfer: () => void;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly transferPending: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const reduceMotion = useReducedMotion();
  const amount = totalFunds(balances, portfolio, legacyPortfolio);
  const hasUnpricedAssets = (balances?.mainWallet?.valuation?.unpricedAssetCount ?? 0) > 0 ||
    (balances?.tradingWallet?.valuation?.unpricedAssetCount ?? 0) > 0;
  const total = hasUnpricedAssets && amount?.baseUnits === 0n ? '—' : money(amount);
  const balanceLabel = hasUnpricedAssets ? 'Priced balance' : 'Total balance';
  return (
    <View style={styles.card}>
      {/* The dropped side. No shadow: the card sits on the page. */}
      <View pointerEvents="none" style={styles.lip} />
      <View style={styles.face}>
        {/* The card's wallpaper: bright green dollar notes laid like bricks across the whole card, as its
            bottom layer, with nothing cut out of it. The balance and label are solid white over a soft
            graphite glow, so they hold on the notes; the buttons are solid. */}
        <DollarBrickBand focus={WALL_FOCUS} />
        {/* The hide toggle at the top right: a white eye on a small raised graphite key, the card's own
            material, so it stands clear of the notes without a label beside it. */}
        <PressableScale
          accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'}
          accessibilityRole="button"
          hitSlop={EYE_HIT_SLOP}
          onPress={() => setHidden((value) => !value)}
          style={styles.eyeKey}
          {...GOOEY_PRESS_EFFECT}
        >
          <EyeIcon color={light.textOnSolid} hidden={hidden} size={EYE_SIZE} />
        </PressableScale>
        {/* No visible label: the figure is the card's subject. Screen readers still hear what it is. */}
        <View
          accessibilityLabel={hidden ? `${balanceLabel} hidden` : `${balanceLabel}, ${total ?? 'loading'}`}
          accessible
          style={styles.figure}
        >
          {total === null ? (
            <View style={styles.pending}>
              <Skeleton
                height={Math.round(typography.balance.fontSize * 0.7)}
                radius={radii.pill}
                style={styles.skeleton}
                width={PENDING_WIDTH}
              />
            </View>
          ) : (
            // Fades in where the placeholder was, on the line it held; later changes roll in place.
            <Animated.View {...(reduceMotion ? {} : { entering: FIGURE_IN })}>
              <BalanceFigure hidden={hidden} text={total} />
            </Animated.View>
          )}
        </View>
        <View style={styles.actions}>
          <View style={styles.actionRow}>
            <ChunkyButton
              icon={<ActionIcon name="deposit" />}
              label="Deposit"
              onPress={() => openActionCard('receive')}
              size="compact"
              style={styles.action}
              variant="onSolid"
            />
            <ChunkyButton
              icon={<ActionIcon name="withdraw" />}
              label="Send"
              onPress={() => openActionCard('withdraw')}
              size="compact"
              style={styles.action}
              variant="onSolid"
            />
          </View>
          <ChunkyButton
            accessibilityHint="Review a transfer from Phoenix wallet to Main wallet"
            disabled={transferPending}
            icon={<ActionIcon name="swap" />}
            label="Transfer"
            onPress={onTransfer}
            size="compact"
            variant="onSolid"
          />
        </View>
      </View>
    </View>
  );
}

/** Decorative: the pill's label names the action. */
function ActionIcon({ name }: { readonly name: 'deposit' | 'withdraw' | 'swap' }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon3D name={name} size={ACTION_ICON_SIZE} />
    </View>
  );
}

const FIGURE_IN = FadeIn.duration(motion.valueFadeMs);

const styles = StyleSheet.create({
  // Room under the face for the lip, as the raised buttons do.
  card: { paddingBottom: CARD_LIP },
  // The lip: the face's own shape, offset down, in the darker step.
  lip: {
    position: 'absolute',
    top: CARD_LIP,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.balanceCardLip,
  },
  // One solid graphite face (no gradient, no sheen) on its lip, clipping its wall of notes to the 32 panel
  // corner: 24 above and below, 20 at the sides, 20 between the figure and the pills.
  face: {
    overflow: 'hidden',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.balanceCard,
  },
  // The label and the figure, read on the graphite the wall fades into behind them (label 5.2:1, figure
  // 10.4:1 at its centre).
  // Kept clear of the eye key on both sides, so a long balance never runs under it.
  figure: { alignItems: 'center', marginHorizontal: EYE_KEY, paddingTop: spacing.xs },
  // Holds the figure's line, so nothing below moves when the number lands.
  pending: { height: typography.balanceRounded.lineHeight, justifyContent: 'center', alignItems: 'center' },
  skeleton: { backgroundColor: light.balanceSkeleton },
  // 36 round plus 4 of slop each side: a 44 target. Graphite face on its darker lip, white eye 10.4:1.
  eyeKey: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.md,
    zIndex: 1,
    width: EYE_KEY,
    height: EYE_KEY,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: EYE_KEY_LIP / 2,
    borderBottomWidth: EYE_KEY_LIP,
    borderBottomColor: light.balanceCardLip,
    borderRadius: EYE_KEY / 2,
    backgroundColor: light.balanceCard,
  },
  actions: { gap: spacing.sm },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
});
