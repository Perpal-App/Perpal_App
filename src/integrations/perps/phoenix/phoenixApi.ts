import { PhoenixHttpError } from '@ellipsis-labs/rise';

export class PhoenixPortfolioDecodeError extends Error {
  constructor(readonly stage: 'trader_state' | 'market_catalog' | 'account_amounts') {
    super('Phoenix returned unreadable portfolio data.');
    this.name = 'PhoenixPortfolioDecodeError';
  }
}

export function isPhoenixRateLimited(cause: unknown): cause is PhoenixHttpError {
  return cause instanceof PhoenixHttpError && cause.status === 429;
}

export function phoenixRetryDelay(
  cause: unknown,
  attempt: number,
  baseMs = 5_000,
  maxMs = 60_000,
): number {
  if (isPhoenixRateLimited(cause)) {
    return Math.min(maxMs, Math.max(baseMs, (cause.retryAfterSeconds ?? 30) * 1_000));
  }
  const delay = Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 3));
  return Math.round(delay * (0.8 + Math.random() * 0.4));
}
