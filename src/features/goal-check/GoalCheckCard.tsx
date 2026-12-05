import { memo, useEffect, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { formatGoalUsdc, summarizeGoal, type GoalPlan } from '@/domain/goals/goalPlan';
import type { WalletBalance } from '@/features/account/public';
import { GoalCheckEditor } from '@/features/goal-check/GoalCheckEditor';
import { useGoalCheck } from '@/features/goal-check/GoalCheckProvider';
import { GoalHistoryComparison } from '@/features/goal-check/GoalHistoryComparison';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

const BALANCE_MAX_AGE_MS = 90_000;

export const GoalCheckCard = memo(function GoalCheckCard({ gatewayOrigin, wallet }: {
  readonly gatewayOrigin: string;
  readonly wallet: Pick<WalletBalance, 'observedAtMs' | 'usdcBaseUnits'> | null;
}) {
  const { plan, status, retry, save } = useGoalCheck();
  const [editing, setEditing] = useState(false);
  const [expiredObservation, setExpiredObservation] = useState(0);
  const observedAtMs = wallet?.observedAtMs ?? 0;

  useEffect(() => {
    const remaining = observedAtMs + BALANCE_MAX_AGE_MS - Date.now();
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setExpiredObservation(observedAtMs), remaining);
    return () => clearTimeout(timer);
  }, [observedAtMs]);

  const balance = wallet !== null && expiredObservation !== observedAtMs && Date.now() - observedAtMs < BALANCE_MAX_AGE_MS
    ? wallet.usdcBaseUnits : null;
  const summary = plan === null || balance === null ? null : summarizeGoal(plan, balance);
  const walletBalance = balance === null ? 'Balance unavailable' : formatGoalUsdc(balance);
  const cancel = () => {
    Keyboard.dismiss();
    setEditing(false);
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Goal Check</Text>
        {plan !== null && !editing ? (
          <Pressable accessibilityRole="button" onPress={() => setEditing(true)} style={styles.linkControl}>
            <Text style={styles.link}>Edit goal</Text>
          </Pressable>
        ) : null}
      </View>

      {editing && status === 'ready' ? (
        <>
          <Text style={styles.detail}>Wallet USDC · {walletBalance}</Text>
          <GoalCheckEditor plan={plan} onCancel={cancel} onSave={async (value) => {
            await save(value);
            setEditing(false);
          }} />
        </>
      ) : (
        <>
          <View style={styles.summary}>
            <Text style={styles.label}>{summary === null ? 'Wallet USDC' : summary.shortfallBaseUnits > 0n ? 'Plan shortfall' : 'Flexible after your plan'}</Text>
            <Text selectable style={styles.figure}>
              {summary !== null
                ? formatGoalUsdc(summary.shortfallBaseUnits > 0n ? summary.shortfallBaseUnits : summary.flexibleBaseUnits)
                : walletBalance}
            </Text>
            {plan === null ? null : (
              <>
                {summary === null ? null : <Text style={styles.detail}>Wallet balance · {walletBalance}</Text>}
                {plan.expenseBaseUnits === 0n ? null : (
                  <Text style={styles.detail}>Upcoming expense · {formatGoalUsdc(plan.expenseBaseUnits)}</Text>
                )}
                <Text style={styles.detail}>Target date · {goalDate(plan.dueDate)}</Text>
                <Text style={styles.detail}>
                  {summary === null ? `Goal target · ${formatGoalUsdc(plan.targetBaseUnits)}`
                    : `Goal covered · ${formatGoalUsdc(summary.goalCoveredBaseUnits)} of ${formatGoalUsdc(plan.targetBaseUnits)}`}
                </Text>
                <Text style={styles.caption}>Your USDC stays spendable in your wallet.</Text>
              </>
            )}
          </View>
          {status === 'ready' && plan === null ? (
            <ChunkyButton label="Set a goal" onPress={() => setEditing(true)} variant="neutral" />
          ) : status === 'error' ? (
            <>
              <Text accessibilityLiveRegion="polite" style={styles.caption}>Could not load your saved goal.</Text>
              <ChunkyButton label="Retry saved goal" onPress={retry} variant="neutral" />
            </>
          ) : null}
          {plan === null ? null : <GoalHistoryComparison gatewayOrigin={gatewayOrigin} targetBaseUnits={plan.targetBaseUnits} />}
        </>
      )}
    </View>
  );
});

function goalDate(date: GoalPlan['dueDate']): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
}

const styles = StyleSheet.create({
  card: { backgroundColor: light.sheet, borderRadius: radii.panel, padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: spacing.md },
  title: { ...interfaceType.headline, color: light.text, flexShrink: 1 },
  summary: { gap: spacing.xs },
  label: { ...interfaceType.body, color: light.textSecondary },
  figure: { ...interfaceType.figureLarge, color: light.text },
  detail: { ...interfaceType.figureCaption, color: light.textSecondary },
  caption: { ...interfaceType.caption, color: light.textSecondary },
  linkControl: { minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.body, color: light.link },
});
