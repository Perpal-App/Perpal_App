import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { EyeIcon } from '@/assets/svg/EyeIcon';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import type { DialogOrigin } from '@/components/ui/ConfirmDialog';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BalanceFigure } from '@/features/portfolio/components/BalanceFigure';
import { WalletNoteArt } from '@/features/portfolio/components/WalletNoteArt';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const KEY = dp(36);
const KEY_HIT_SLOP = 4;
/** An action's round key: large enough to read as the button, the label under it. */
const ACTION = dp(48);
/**
 * The action's 3D object, seated in its key: just over half the key's width, the proportion a glyph in a
 * round action key keeps (iOS, Material), so the key frames it with even room on every side.
 */
const ACTION_ICON = dp(26);
const SEND_ICON = dp(32);
const PENDING_WIDTH = dp(168);

/**
 * The combined balance and its three actions on one flat, near-black card: no pattern, no blur, no lip,
 * no sheen. The figure leads in white, centred, with no label over it; the analysis and hide keys sit in the top corners; the
 * actions are round keys in a lighter step with a white line mark and a one-word label under each, the
 * way premium wallets set them, so the card reads calm and the figure is the only loud thing on it.
 */
export function PortfolioSummaryCard({
  balances,
  hidden,
  legacyPortfolio,
  onToggleHidden,
  onTransfer,
  portfolio,
  transferPending,
}: {
  readonly balances: WalletBalances | null;
  readonly hidden: boolean;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null | undefined;
  readonly onToggleHidden: () => void;
  /** Given where the Transfer button is, so its review grows out of it. */
  readonly onTransfer: (origin?: DialogOrigin) => void;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly transferPending: boolean;
}) {
  const router = useRouter();
  const transferButton = useRef<View>(null);
  const reduceMotion = useReducedMotion();
  const amount = totalFunds(balances, portfolio, legacyPortfolio);
  const hasUnpricedAssets = (balances?.mainWallet?.valuation?.unpricedAssetCount ?? 0) > 0 ||
    (legacyPortfolio !== undefined && (balances?.tradingWallet?.valuation?.unpricedAssetCount ?? 0) > 0);
  const total = hasUnpricedAssets && amount?.baseUnits === 0n ? '—' : money(amount);
  const balanceLabel = hasUnpricedAssets ? 'Priced balance' : 'Total balance';
  const transfer = () => {
    // From the button's centre, so the review grows out of it and closes back into it.
    const node = transferButton.current;
    if (node === null) {
      onTransfer();
      return;
    }
    node.measureInWindow((x, y, width, height) => onTransfer({ x: x + width / 2, y: y + height / 2 }));
  };
  return (
    <View style={styles.card}>
      {/* The card's silver sheen, under everything on it. */}
      <WalletNoteArt />
      <View style={styles.top}>
        <PressableScale
          accessibilityHint="Shows what moved your balance and where it is held"
          accessibilityLabel="Portfolio analysis"
          accessibilityRole="button"
          hitSlop={KEY_HIT_SLOP}
          // Its own screen, pushed with the app's forward zoom; a hidden balance stays hidden there.
          onPress={() => router.push({ pathname: '/portfolio-analysis', params: hidden ? { hidden: '1' } : {} })}
          pressedScale={0.92}
          style={styles.key}
        >
          <Ionicons color={light.wallet.ink} name="pie-chart-outline" size={dp(18)} />
        </PressableScale>
        <PressableScale
          accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'}
          accessibilityRole="button"
          hitSlop={KEY_HIT_SLOP}
          onPress={onToggleHidden}
          pressedScale={0.92}
          style={styles.key}
        >
          <EyeIcon color={light.wallet.ink} hidden={hidden} size={dp(18)} />
        </PressableScale>
      </View>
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
          <Animated.View {...(reduceMotion ? {} : { entering: FIGURE_IN })}>
            <BalanceFigure hidden={hidden} text={total} />
          </Animated.View>
        )}
      </View>
      <View style={styles.actions}>
        <Action icon="deposit" label="Deposit" onPress={() => openActionCard('receive')} />
        {/* The paper plane is a thin diagonal that fills less of its grid than the plus or the arrows, so it
            is drawn a step larger to read at the same weight. */}
        <Action icon="withdraw" iconSize={SEND_ICON} label="Send" onPress={() => openActionCard('withdraw')} />
        <View collapsable={false} ref={transferButton} style={styles.actionSlot}>
          <Action
            disabled={transferPending}
            hint="Review a transfer from the Trading Account to your wallet"
            icon="transfer"
            label="Transfer"
            onPress={transfer}
          />
        </View>
      </View>
    </View>
  );
}

/** One action: its 3D object straight on the card, no plate, and its one-word label under it. */
function Action({ disabled = false, hint, icon, iconSize = ACTION_ICON, label, onPress }: {
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly icon: Icon3DName;
  /** For an object that fills less of its grid than the others, so all read at one weight. */
  readonly iconSize?: number;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <PressableScale
      {...(hint === undefined ? {} : { accessibilityHint: hint })}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      pressedScale={0.94}
      style={[styles.action, disabled && styles.disabled]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.actionKey}>
        <Icon3D grounded name={icon} size={iconSize} />
      </View>
      <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.actionLabel}>{label}</FitText>
    </PressableScale>
  );
}

const FIGURE_IN = FadeIn.duration(motion.valueFadeMs);

const styles = StyleSheet.create({
  // One near-black face on the page (15.2:1 against it) under a silver sheen, the 32 corner clipping it,
  // 20 inside.
  card: {
    overflow: 'hidden',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.wallet.face,
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  // A round key one step lighter than the face, the mark white on it (12.5:1). 44 to touch with its slop.
  key: { width: KEY, height: KEY, alignItems: 'center', justifyContent: 'center', borderRadius: KEY / 2, backgroundColor: light.wallet.key },
  // The figure alone, centred (no label: it is the card's subject; screen readers hear what it is).
  figure: { alignItems: 'center', marginTop: -spacing.xs },
  pending: { height: typography.balanceRounded.lineHeight, justifyContent: 'center', alignItems: 'center' },
  skeleton: { backgroundColor: light.wallet.skeleton },
  actions: { flexDirection: 'row', justifyContent: 'space-around', paddingTop: spacing.xs },
  actionSlot: { flex: 1 },
  action: { flex: 1, alignItems: 'center', gap: spacing.xs },
  // An opaque round key one step lighter than the face, the same key as the eye and the analysis keys
  // above, so the card's controls read as one set. Opaque, never a white wash: a translucent white over the
  // near-black turned muddy grey and made the full-colour objects look pasted on.
  actionKey: { width: ACTION, height: ACTION, alignItems: 'center', justifyContent: 'center', borderRadius: ACTION / 2, backgroundColor: light.wallet.key },
  // Poppins SemiBold 14 in white (16.9:1 on the face): bolder, so the label holds beside a full-colour object.
  actionLabel: { ...typography.chipLabel, textAlign: 'center', color: light.wallet.ink },
  disabled: { opacity: 0.5 },
});
