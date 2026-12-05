import { StyleSheet, Text, View } from 'react-native';

import { formatGoalUsdc, summarizeGoal } from '@/domain/goals/goalPlan';
import { useGoalCheck } from '@/features/goal-check/GoalCheckProvider';
import { colors, interfaceType, spacing } from '@/theme/tokens';

export function GoalFundingImpact({ walletBaseUnits, transferBaseUnits }: {
  readonly walletBaseUnits: bigint;
  readonly transferBaseUnits: bigint;
}) {
  const { plan } = useGoalCheck();
  if (plan === null) return null;
  const after = summarizeGoal(plan, walletBaseUnits, transferBaseUnits);
  const copy = after.shortfallBaseUnits > 0n
    ? `After this transfer, your plan is ${formatGoalUsdc(after.shortfallBaseUnits)} short.`
    : `After this transfer, ${formatGoalUsdc(after.flexibleBaseUnits)} stays flexible.`;
  return <GoalReviewLine copy={copy} />;
}

export function GoalWalletImpact({ kind }: { readonly kind: 'collateral' | 'order' }) {
  const { plan } = useGoalCheck();
  if (plan === null) return null;
  return <GoalReviewLine copy={kind === 'order'
    ? 'Uses Phoenix collateral. Your wallet USDC plan stays the same.'
    : 'Uses USDC from your trading wallet. Your wallet USDC plan stays the same.'} />;
}

function GoalReviewLine({ copy }: { readonly copy: string }) {
  return (
    <View style={styles.row}>
      <Text accessibilityRole="header" style={styles.label}>Goal Check</Text>
      <Text style={styles.detail}>{copy}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xxs },
  label: { ...interfaceType.control, color: colors.textPrimary },
  detail: { ...interfaceType.figureCaption, color: colors.textSecondary },
});
