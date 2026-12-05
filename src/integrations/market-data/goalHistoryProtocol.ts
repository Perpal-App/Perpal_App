export const GOAL_HISTORY_PATH = '/v1/goal-history';
export const GOAL_HISTORY_DAYS = 30;
export const GOAL_HISTORY_DAY_MS = 86_400_000;
export const GOAL_HISTORY_WEEK_MS = 7 * GOAL_HISTORY_DAY_MS;

export const NEWS_HISTORY_COINS = ['bitcoin', 'ethereum', 'solana'] as const;
export type NewsHistoryCoin = (typeof NEWS_HISTORY_COINS)[number];

export function isNewsHistoryCoin(value: unknown): value is NewsHistoryCoin {
  return NEWS_HISTORY_COINS.some((coin) => coin === value);
}

export type GoalHistoryPoint = { readonly atMs: number; readonly priceUsd: string };
export type GoalHistoryWindow = {
  readonly start: GoalHistoryPoint;
  readonly end: GoalHistoryPoint;
};

export type GoalHistory = GoalHistoryWindow & {
  readonly asset: string;
  readonly source: 'CoinGecko';
  readonly worstWeek: GoalHistoryWindow | null;
};
