import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EyeIcon } from '@/assets/svg/EyeIcon';
import { SkeletonText } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { ConcealedValue } from '@/components/ui/ConcealedValue';
import { GOOEY_PRESS_EFFECT, PressableScale } from '@/components/ui/PressableScale';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';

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

  return (
    <View style={styles.card}>
      <View style={styles.heroRow}>
        <Text style={styles.label}>Total balance</Text>
        <PressableScale
          accessibilityLabel={hidden ? 'Show total balance' : 'Hide total balance'}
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
    </View>
  );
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
  heroRow: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: layout.minTouchTarget,
    paddingHorizontal: layout.minTouchTarget,
  },
  label: { ...typography.fieldLabel, color: light.portfolioLabel, textAlign: 'center' },
  reveal: {
    position: 'absolute',
    right: 0,
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBlock: { alignItems: 'center' },
  hero: { ...typography.balance, color: light.portfolioInk, includeFontPadding: false, textAlign: 'center' },
  heroPending: { height: typography.balance.lineHeight, justifyContent: 'center', alignItems: 'center' },
});
