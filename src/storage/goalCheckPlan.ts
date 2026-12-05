import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';

import { goalPlanFromInput, type GoalPlan } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { privateIdentifier } from '@/storage/privateIdentifier';

function storageKey(owner: string): string {
  return `perpal.goals.v1.${privateIdentifier('goal-check', owner)}`;
}

export async function readGoalCheckPlan(owner: string): Promise<GoalPlan | null> {
  const stored = await getItemAsync(storageKey(owner));
  if (stored === null) return null;
  try {
    const record = JSON.parse(stored) as Record<string, unknown> | null;
    if (typeof record?.expense !== 'string' || typeof record.target !== 'string' || typeof record.dueDate !== 'string') {
      return null;
    }
    return goalPlanFromInput(record.expense, record.target, record.dueDate);
  } catch {
    return null;
  }
}

export async function writeGoalCheckPlan(owner: string, plan: GoalPlan | null): Promise<void> {
  const key = storageKey(owner);
  if (plan === null) {
    await deleteItemAsync(key);
    return;
  }
  await setItemAsync(key, JSON.stringify({
    expense: formatAmount(amountFromBaseUnits(plan.expenseBaseUnits, 6)),
    target: formatAmount(amountFromBaseUnits(plan.targetBaseUnits, 6)),
    dueDate: plan.dueDate,
  }));
}
