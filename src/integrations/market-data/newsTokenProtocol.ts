export type NewsToken = {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly priceUsd: string | null;
  readonly change24hBps: number | null;
  readonly observedAtMs: number | null;
};

export const NEWS_TOKEN_LIMIT = 3;
export const NEWS_PRICE_DECIMALS = 18;
export const NEWS_PRICE_MAX_AGE_MS = 30 * 60_000;
