import { compareGoalWithHistory, goalPlanFromInput, summarizeGoal } from '@/domain/goals/goalPlan';

const plan = goalPlanFromInput('25', '100', '2027-01-20');

describe('Goal Check', () => {
  it('earmarks expenses first and updates coverage as the USDC balance changes', () => {
    expect(summarizeGoal(plan, 110_000_000n)).toEqual({
      goalCoveredBaseUnits: 85_000_000n,
      flexibleBaseUnits: 0n,
      shortfallBaseUnits: 15_000_000n,
    });
    expect(summarizeGoal(plan, 150_000_000n)).toEqual({
      goalCoveredBaseUnits: 100_000_000n,
      flexibleBaseUnits: 25_000_000n,
      shortfallBaseUnits: 0n,
    });
  });

  it('projects a reviewed transfer down to one USDC base unit', () => {
    expect(summarizeGoal(plan, 150_000_000n, 25_000_001n).shortfallBaseUnits).toBe(1n);
  });

  it('validates the goal and date while allowing an empty expense', () => {
    expect(goalPlanFromInput('', '1,25', '2028-02-29').targetBaseUnits).toBe(1_250_000n);
    expect(() => goalPlanFromInput('', '1', '2027-02-29')).toThrow();
    expect(() => goalPlanFromInput('', '0', '2027-01-20')).toThrow();
  });

  it('applies the historical price ratio without rounding up a spendable unit', () => {
    expect(compareGoalWithHistory(100_000_001n, '150.00000000', '100.00000000')).toBe(66_666_667n);
  });
});
