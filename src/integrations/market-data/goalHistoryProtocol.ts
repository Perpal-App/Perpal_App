export const GOAL_HISTORY_PATH = '/v1/goal-history';
export const TOKEN_CHART_VIEW_PARAM = 'view';
export const TOKEN_CHART_VIEW = 'chart';
export const TOKEN_CHART_PRICE_DECIMALS = 18;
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
  /**
   * The window's prices oldest first, one every `GOAL_HISTORY_SERIES_STEP_MS`, for drawing it. Empty from a
   * gateway that does not send them.
   */
  readonly series: readonly GoalHistoryPoint[];
};
/** The series' spacing: every six hours, about 120 points over the thirty days. */
export const GOAL_HISTORY_SERIES_STEP_MS = 6 * 3_600_000;
