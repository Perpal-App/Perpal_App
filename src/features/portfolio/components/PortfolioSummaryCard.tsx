import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EyeIcon } from '@/assets/svg/EyeIcon';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { GOOEY_PRESS_EFFECT, PressableScale } from '@/components/ui/PressableScale';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { BalanceFigure } from '@/features/portfolio/components/BalanceFigure';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { light, radii, spacing, typography } from '@/theme/tokens';

/** Icons in the compact pills: 20, beside a 15pt label on a 44 face, as on the home card. */
const ACTION_ICON_SIZE = 20;
const EYE_SIZE = 18;
/** Brings the eye's 18pt glyph up to a 44pt target. */
const EYE_HIT_SLOP = 13;
const PENDING_WIDTH = 168;
/** The card's dropped side: thin, so it reads as an edge, not as the card lifting off the page. */
const CARD_LIP = 3;

/**
 * The account's total and the two ways to move money, on a raised dark grey slab lit like the 3D
 * icons (`light.balanceCard*`): a face shaded from the upper left with a faint sheen and rim, on a
 * thin darker lip, with no drop shadow so it sits on the page. The label and the hide toggle sit on top, the figure is
 * centred under them (masked by big asterisks when hidden, `BalanceFigure`), and the white Deposit
 * and Send pills close it. Setup states are the Portfolio screen's own. This is the app's only
 * balance card; Home no longer has one.
 */
export function PortfolioSummaryCard({
  balances,
  legacyPortfolio,
  portfolio,
}: {
  readonly balances: WalletBalances | null;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
}) {
  const [hidden, setHidden] = useState(false);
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
        {/* Light from the upper left, like the 3D icons: the face shades toward the lower right, a
            faint sheen clears the top, and a hairline rim catches the edge. */}
        <LinearGradient
          colors={[light.balanceCard, light.balanceCardDeep]}
          end={{ x: 1, y: 1 }}
          pointerEvents="none"
          start={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        <LinearGradient
          colors={light.balanceCardSheen}
          end={{ x: 0.5, y: 0.5 }}
          pointerEvents="none"
          start={{ x: 0.2, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={styles.rim} />
        <View style={styles.figure}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>{balanceLabel}</Text>
            <PressableScale
              accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'}
              accessibilityRole="button"
              hitSlop={EYE_HIT_SLOP}
              onPress={() => setHidden((value) => !value)}
              {...GOOEY_PRESS_EFFECT}
            >
              <EyeIcon color={light.balanceLabel} hidden={hidden} size={EYE_SIZE} />
            </PressableScale>
          </View>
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
            <BalanceFigure hidden={hidden} text={total} />
          )}
        </View>
        <View style={styles.actions}>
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
      </View>
    </View>
  );
}

/** Decorative: the pill's label names the action. */
function ActionIcon({ name }: { readonly name: 'deposit' | 'withdraw' }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Icon3D name={name} size={ACTION_ICON_SIZE} />
    </View>
  );
}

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
  // 24 in, 24 between the figure and the pills, the 32 panel corner.
  face: {
    overflow: 'hidden',
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.balanceCardDeep,
  },
  rim: {
    ...StyleSheet.absoluteFill,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: light.balanceCardRim,
  },
  figure: { alignItems: 'center', gap: spacing.xxs },
  // Holds the figure's line, so nothing below moves when the number lands.
  pending: { height: typography.balance.lineHeight, justifyContent: 'center', alignItems: 'center' },
  skeleton: { backgroundColor: light.balanceSkeleton },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // 5.23:1 at the face's lightest point.
  label: { ...typography.bodyCompact, color: light.balanceLabel },
  actions: { flexDirection: 'row', gap: spacing.md },
  action: { flex: 1 },
});
