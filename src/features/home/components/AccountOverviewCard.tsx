import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { money, totalFunds } from '@/domain/portfolio/accountFigures';
import type { WalletBalances } from '@/features/account/hooks/useWalletBalances';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { openActionCard } from '@/storage/actionCard';
import { light, radii, spacing, typography } from '@/theme/tokens';

/** Icons in the compact pills: 20, beside a 15pt label on a 44 face (about 45% of its height). */
const ACTION_ICON_SIZE = 20;
/** Width of the pending bar, about the width of a five-figure balance. */
const PENDING_WIDTH = 168;

/**
 * The account's total balance and the two ways to move money: a charcoal card with the figure
 * centred, its label under it, and two white pills. Deposit and Send open their cards over the
 * screen (`ActionCard`), never a new screen. While trading still needs setting up, that one
 * action takes the place of the pair.
 */
export function AccountOverviewCard({
  balances,
  legacyPortfolio,
  portfolio,
  walletAction,
}: {
  readonly balances: WalletBalances | null;
  readonly legacyPortfolio: PhoenixPortfolioSnapshot | null;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly walletAction: { readonly label: string; readonly onPress: () => void } | null;
}) {
  const total = money(totalFunds(balances, portfolio, legacyPortfolio));

  return (
    <View style={styles.card}>
      <View style={styles.figure}>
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
          <View accessibilityLiveRegion="polite">
            <RollingText style={styles.total} text={total} />
          </View>
        )}
        <Text style={styles.label}>Total balance</Text>
      </View>
      {walletAction === null ? (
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
      ) : (
        <ChunkyButton
          label={walletAction.label}
          onPress={walletAction.onPress}
          size="compact"
          variant="onSolid"
        />
      )}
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
  card: {
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.balanceCard,
  },
  figure: { alignItems: 'center' },
  total: { ...typography.balance, textAlign: 'center', color: light.textOnSolid },
  // Holds the figure's line, so nothing below moves when the number lands.
  pending: { height: typography.balance.lineHeight, justifyContent: 'center' },
  skeleton: { backgroundColor: light.balanceSkeleton },
  label: { ...typography.bodyCompact, textAlign: 'center', color: light.balanceLabel },
  actions: { flexDirection: 'row', gap: spacing.md },
  action: { flex: 1 },
});
