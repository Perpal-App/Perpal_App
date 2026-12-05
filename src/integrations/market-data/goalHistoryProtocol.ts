export const GOAL_HISTORY_PATH = '/v1/goal-history';
export const GOAL_HISTORY_DAYS = 30;
export const GOAL_HISTORY_DAY_MS = 86_400_000;

export type GoalHistoryPoint = { readonly atMs: number; readonly priceUsd: string };

export type GoalHistory = {
  readonly asset: 'SOL';
  readonly source: 'CoinGecko';
  readonly start: GoalHistoryPoint;
  readonly end: GoalHistoryPoint;
};
