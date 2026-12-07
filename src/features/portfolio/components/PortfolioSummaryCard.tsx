import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { EyeIcon } from '@/assets/svg/EyeIcon';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import type { DialogOrigin } from '@/components/ui/ConfirmDialog';
import { GOOEY_PRESS_EFFECT, PressableScale } from '@/components/ui/PressableScale';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BalanceFigure } from '@/features/portfolio/components/BalanceFigure';
import { DollarBrickBand, type WallFocus, type WallSpan } from '@/features/portfolio/components/DollarBrickBand';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

/** Icons in the compact pills: 20, beside a 15pt label on a 44 face, as on the home card. */
const ACTION_ICON_SIZE = 18;
/** The window width from which the three actions carry their icons. */
const ROOMY_WIDTH = 375;
const EYE_SIZE = 18;
/** The eye's raised key, and its lip. */
const EYE_KEY = 36;
const EYE_KEY_LIP = 2;
/** The 3D pie on the analysis key: a touch larger than the eye glyph, as a 3D object reads smaller. */
const ANALYSIS_ICON = 22;
/** The card's rhythm, on the 8pt grid: 40 above the figure (clear under the two keys), 24 to the buttons. */
const FACE_TOP = spacing.xxxl;
const FACE_GAP = spacing.xl;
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
  /** Given where the Transfer button is, so its review grows out of it. */
  readonly onTransfer: (origin?: DialogOrigin) => void;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly transferPending: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const transferButton = useRef<View>(null);
  // Where the balance and the buttons actually sit, from their own layout, for the frosted blur behind
  // them: it follows the card at any size, text scale or balance, with nothing hard-coded.
  const [focus, setFocus] = useState<WallFocus>({ figure: null, buttons: null });
  const spanOf = (event: LayoutChangeEvent): WallSpan => ({ y: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height });
  const measureFigure = (event: LayoutChangeEvent) => {
    const span = spanOf(event);
    setFocus((current) => (sameSpan(current.figure, span) ? current : { ...current, figure: span }));
  };
  const measureButtons = (event: LayoutChangeEvent) => {
    const span = spanOf(event);
    setFocus((current) => (sameSpan(current.buttons, span) ? current : { ...current, buttons: span }));
  };
  // Below a 360pt window a third of the row is too narrow for an icon and a label; the label stays.
  const roomy = useWindowDimensions().width >= ROOMY_WIDTH;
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
        <DollarBrickBand focus={focus} />
        {/* The hide toggle at the top right: a white eye on a small raised graphite key, the card's own
            material, so it stands clear of the notes without a label beside it. */}
        <PressableScale
          accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'}
          accessibilityRole="button"
          hitSlop={EYE_HIT_SLOP}
          onPress={() => setHidden((value) => !value)}
          style={[styles.key, styles.eyeKey]}
          {...GOOEY_PRESS_EFFECT}
        >
          <EyeIcon color={light.textOnSolid} hidden={hidden} size={EYE_SIZE} />
        </PressableScale>
        {/* Portfolio analysis at the top left, the eye's twin: the 3D pie on the same graphite key. */}
        <PressableScale
          accessibilityHint="Shows where your balance is held"
          accessibilityLabel="Portfolio analysis"
          accessibilityRole="button"
          hitSlop={EYE_HIT_SLOP}
          onPress={() => openActionCard('analysis')}
          style={[styles.key, styles.analysisKey]}
          {...GOOEY_PRESS_EFFECT}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="analysis" size={ANALYSIS_ICON} />
          </View>
        </PressableScale>
        {/* No visible label: the figure is the card's subject. Screen readers still hear what it is. */}
        <View
          accessibilityLabel={hidden ? `${balanceLabel} hidden` : `${balanceLabel}, ${total ?? 'loading'}`}
          accessible
          onLayout={measureFigure}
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
        {/* Three actions in one row, each its 3D mark over a one-word label (`size="third"`). */}
        <View onLayout={measureButtons} style={styles.actions}>
          <ChunkyButton
            icon={roomy ? <ActionIcon name="deposit" /> : undefined}
            label="Deposit"
            onPress={() => openActionCard('receive')}
            size="third"
            style={styles.action}
            variant="onSolid"
          />
          <ChunkyButton
            icon={roomy ? <ActionIcon name="withdraw" /> : undefined}
            label="Send"
            onPress={() => openActionCard('withdraw')}
            size="third"
            style={styles.action}
            variant="onSolid"
          />
          <View collapsable={false} ref={transferButton} style={styles.action}>
          <ChunkyButton
            accessibilityHint="Review a transfer from the Trading Account to your wallet"
            disabled={transferPending}
            icon={roomy ? <ActionIcon name="transfer" /> : undefined}
            label="Transfer"
            onPress={() => {
              // The button's centre on screen, so the review card grows out of it like the notifications
              // grow from the bell, and closes back into it.
              const node = transferButton.current;
              if (node === null) {
                onTransfer();
                return;
              }
              node.measureInWindow((x, y, width, height) => onTransfer({ x: x + width / 2, y: y + height / 2 }));
            }}
            size="third"
            variant="onSolid"
          />
          </View>
        </View>
      </View>
    </View>
  );
}

/** Decorative: the pill's label names the action. */
function ActionIcon({ name }: { readonly name: 'deposit' | 'withdraw' | 'transfer' }) {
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
  // corner, on the 8pt rhythm above (`FACE_TOP`, `FACE_GAP`).
  face: {
    overflow: 'hidden',
    gap: FACE_GAP,
    paddingTop: FACE_TOP,
    paddingBottom: spacing.xl,
    paddingHorizontal: spacing.xl,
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
  key: {
    position: 'absolute',
    top: spacing.md,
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
  eyeKey: { right: spacing.md },
  // The analysis key mirrors the eye key at the top left.
  analysisKey: { left: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.xs },
  action: { flex: 1, minWidth: 0 },
});

function sameSpan(a: WallSpan | null, b: WallSpan): boolean {
  return a !== null && a.y === b.y && a.height === b.height;
}
