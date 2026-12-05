import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EyeIcon } from '@/assets/svg/EyeIcon';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { ConcealedValue } from '@/components/ui/ConcealedValue';
import { GOOEY_PRESS_EFFECT, PressableScale } from '@/components/ui/PressableScale';
import { addAmounts, amountFromBaseUnits, parseAmount, type Amount } from '@/domain/money/amount';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';

const USD_DECIMALS = 6;

/**
 * The portfolio's headline as a flat, creamy pastel card, like the solid tiles in health and fintech
 * dashboards: one soft lavender fill, dark ink, and a white strip inside. Everything is centred on the card's axis: the label, the total balance large
 * and rolling as it changes, and one frosted strip (white at 10%, a 14% edge) split by a hairline into
 * where the money is, wallet and trading on Phoenix. The eye in the corner hides every figure. The
 * gradient and glow are static, so the card costs nothing per frame.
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
  const total = money(totalFunds(balances, portfolio, legacyPortfolio));
  const wallet = money(sum(valued(balances?.mainWallet), valued(balances?.tradingWallet)));
  const trading = money(sum(equity(portfolio), equity(legacyPortfolio)));

  return (
    <View style={styles.card}>
      <View style={styles.heroRow}>
        <Text style={styles.label}>Total balance</Text>
        <PressableScale
          accessibilityLabel={hidden ? 'Show balances' : 'Hide balances'}
          accessibilityRole="button"
          onPress={() => setHidden((value) => !value)}
          style={styles.reveal}
          {...GOOEY_PRESS_EFFECT}
        >
          <EyeIcon color={light.portfolioLabel} hidden={hidden} />
        </PressableScale>
      </View>
      {total === null ? (
        <View style={styles.heroPending}>
          <SkeletonText metrics={typography.balance} width={168} />
        </View>
      ) : hidden ? (
        <View style={styles.heroBlock}>
          <ConcealedValue hidden style={styles.hero} value={total} />
        </View>
      ) : (
        <View accessibilityLiveRegion="polite" style={styles.heroBlock}>
          <RollingText style={styles.hero} text={total} />
        </View>
      )}
      <View style={styles.strip}>
        <Split hidden={hidden} label="Wallet" value={wallet} />
        <View style={styles.rule} />
        <Split hidden={hidden} label="Trading" value={trading} />
      </View>
    </View>
  );
}

function Split({
  hidden,
  label,
  value,
}: {
  readonly hidden: boolean;
  readonly label: string;
  readonly value: string | null;
}) {
  return (
    <View accessibilityLabel={`${label}, ${hidden ? 'hidden' : value ?? 'loading'}`} accessible style={styles.split}>
      <Text style={styles.splitLabel}>{label}</Text>
      {value === null ? (
        <SkeletonText role="label" width={64} />
      ) : (
        <ConcealedValue hidden={hidden} style={styles.splitValue} value={value} />
      )}
    </View>
  );
}

function valued(wallet: WalletBalances['mainWallet'] | undefined): Amount | null {
  if (wallet === undefined) return null;
  if (wallet === null) return amountFromBaseUnits(0n, USD_DECIMALS);
  return wallet.valuation === null ? null : amountFromBaseUnits(wallet.valuation.usdBaseUnits, USD_DECIMALS);
}

function equity(snapshot: PhoenixPortfolioSnapshot | null): Amount | null {
  if (snapshot === null) return amountFromBaseUnits(0n, USD_DECIMALS);
  try {
    return parseAmount(snapshot.accountEquity, USD_DECIMALS);
  } catch {
    return null;
  }
}

function sum(left: Amount | null, right: Amount | null): Amount | null {
  if (left === null || right === null) return null;
  try {
    return addAmounts(left, right);
  } catch {
    return null;
  }
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: light.portfolioCardEdge,
    backgroundColor: light.portfolioCard,
  },
  // The label centred, the eye pinned to the right edge without pushing it off centre.
  heroRow: { alignItems: 'center', justifyContent: 'center', minHeight: layout.minTouchTarget - spacing.xs },
  label: { ...typography.fieldLabel, color: light.portfolioLabel, letterSpacing: 0.2 },
  reveal: {
    position: 'absolute',
    right: -spacing.xs,
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The figure leads: the brand face, centred, tracked a little tight as display type is.
  heroBlock: { alignItems: 'center' },
  hero: { ...typography.balance, color: light.portfolioInk, includeFontPadding: false, textAlign: 'center' },
  heroPending: { height: typography.balance.lineHeight, justifyContent: 'center', alignItems: 'center' },
  // One frosted strip, 16 inside a 32 card: radius 16 (perpal-mobile-layout).
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: light.portfolioTileEdge,
    backgroundColor: light.portfolioTile,
  },
  split: { flex: 1, alignItems: 'center', gap: 2 },
  rule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: light.portfolioRule },
  splitLabel: { ...typography.caption, color: light.portfolioLabel },
  splitValue: { ...typography.rowLabel, color: light.portfolioInk, fontVariant: ['tabular-nums'], textAlign: 'center' },
});
