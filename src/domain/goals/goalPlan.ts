import { amountFromBaseUnits, formatAmountWithCommas, parseAmount } from '@/domain/money/amount';

export type GoalPlan = {
  readonly expenseBaseUnits: bigint;
  readonly targetBaseUnits: bigint;
  readonly dueDate: string;
};

const USDC_DECIMALS = 6;
const MAX_USDC_BASE_UNITS = (1n << 64n) - 1n;

export function goalPlanFromInput(expense: string, target: string, dueDate: string): GoalPlan {
  const expenseBaseUnits = expense.trim() === '' ? 0n : goalAmount(expense, 'Enter a valid expense amount.');
  const targetBaseUnits = goalAmount(target, 'Enter a goal amount greater than zero.');
  if (targetBaseUnits === 0n) throw new Error('Enter a goal amount greater than zero.');
  if (!isGoalDate(dueDate)) throw new Error('Enter a valid goal date in YYYY-MM-DD format.');
  return { expenseBaseUnits, targetBaseUnits, dueDate };
}

function goalAmount(input: string, error: string): bigint {
  try {
    if (input.length > 22) throw new Error(error);
    const { baseUnits } = parseAmount(input.replace(',', '.'), USDC_DECIMALS);
    if (baseUnits < 0n || baseUnits > MAX_USDC_BASE_UNITS) throw new Error(error);
    return baseUnits;
  } catch {
    throw new Error(error);
  }
}

function isGoalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${value}T`);
}

export function formatGoalUsdc(value: bigint): string {
  return `${formatAmountWithCommas(amountFromBaseUnits(value, USDC_DECIMALS))} USDC`;
}

export function summarizeGoal(plan: GoalPlan, walletBaseUnits: bigint, spendBaseUnits = 0n) {
  const afterSpend = walletBaseUnits - spendBaseUnits;
  const afterExpense = afterSpend - plan.expenseBaseUnits;
  const afterPlan = afterExpense - plan.targetBaseUnits;
  return {
    goalCoveredBaseUnits: afterExpense <= 0n ? 0n : afterPlan >= 0n ? plan.targetBaseUnits : afterExpense,
    flexibleBaseUnits: afterPlan > 0n ? afterPlan : 0n,
    shortfallBaseUnits: afterPlan < 0n ? -afterPlan : 0n,
  };
}

export function compareGoalWithHistory(targetBaseUnits: bigint, startPrice: string, endPrice: string): bigint {
  const start = parseAmount(startPrice, 8).baseUnits;
  const end = parseAmount(endPrice, 8).baseUnits;
  if (start <= 0n || end <= 0n) throw new Error('Historical prices are unavailable.');
  return targetBaseUnits * end / start;
}
