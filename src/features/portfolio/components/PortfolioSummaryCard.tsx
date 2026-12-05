import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { EyeIcon } from '@/assets/svg/EyeIcon';
import { SkeletonText } from '@/components/feedback/Skeleton';
import {
  GOOEY_PRESS_EFFECT,
  PressableScale,
} from '@/components/ui/PressableScale';
import { ConcealedValue } from '@/components/ui/ConcealedValue';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, gradients, interfaceType, layout, radii, spacing } from '@/theme/tokens';

export function PortfolioSummaryCard({
  balances,
  legacyPortfolio,
  onViewAssets,
  portfolio,
}: {
  readonly balances: WalletBalances | null;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null;
  readonly onViewAssets: () => void;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
}) {
  // The balance toggle is local to this screen.
  const [hidden, setHidden] = useState(false);

  const totalDisplay = money(totalFunds(balances, portfolio, legacyPortfolio));

  return (
    <LinearGradient
      colors={gradients.profilePanel.colors}
      end={{ x: 1, y: 1 }}
      locations={gradients.profilePanel.locations}
      start={{ x: 0, y: 0 }}
      style={styles.card}
    >
      <LinearGradient
        colors={gradients.cardSheen.colors}
        end={{ x: 0.5, y: 1 }}
        locations={gradients.cardSheen.locations}
        pointerEvents="none"
        start={{ x: 0.5, y: 0 }}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.heroRow}>
        <Text style={styles.label}>Total balance</Text>

        <PressableScale
          accessibilityHint="Opens wallet holdings and trading equity"
          accessibilityLabel="View assets"
          accessibilityRole="button"
          onPress={onViewAssets}
          style={styles.assets}
        >
          <Text style={styles.assetsText}>Assets</Text>
          <ChevronIcon />
        </PressableScale>

        <PressableScale
          accessibilityLabel={hidden ? 'Show total balance' : 'Hide total balance'}
          accessibilityRole="button"
          onPress={() => setHidden((value) => !value)}
          style={styles.reveal}
          {...GOOEY_PRESS_EFFECT}
        >
          <EyeIcon hidden={hidden} />
        </PressableScale>
      </View>

      {totalDisplay === null ? (
        <View style={styles.heroPending}>
          <SkeletonText metrics={interfaceType.amountLarge} width={168} />
        </View>
      ) : (
        <ConcealedValue
          accessibilityLiveRegion="polite"
          hidden={hidden}
          style={styles.hero}
          value={totalDisplay}
        />
      )}
    </LinearGradient>
  );
}

function ChevronIcon() {
  return (
    <Svg height={13} viewBox="0 0 24 24" width={13}>
      <Path
        d="m9 6 6 6-6 6"
        fill="none"
        stroke={colors.textPrimary}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2.6}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  card: {
    overflow: 'hidden',
    gap: spacing.md,
    padding: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassEdge,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
  },
  heroRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  label: { ...interfaceType.overline, flexGrow: 1, flexShrink: 1, color: colors.textSecondary },
  assets: {
    minHeight: layout.minTouchTarget,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
  },
  assetsText: { ...interfaceType.controlCompact, flexShrink: 1, color: colors.textPrimary },
  hero: { ...interfaceType.amountLarge, color: colors.textPrimary },
  heroPending: { minHeight: interfaceType.amountLarge.lineHeight, justifyContent: 'center' },
  reveal: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
