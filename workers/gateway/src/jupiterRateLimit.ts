import { errorResponse } from './gatewayResponses';

const DEFAULT_BACKOFF_MS = 1_000;
const MAX_RESET_MS = 120_000;
const RESET_MARGIN_MS = 75;
// Quote and build share Jupiter's main bucket. A busy isolate can stop sending requests during its reset window.
const retryAtByOrigin = new Map<string, number>();

export function observeJupiterRateLimit(origin: string, response: Response): void {
  const exhausted = response.ok && response.headers.get('x-ratelimit-remaining') === '0';
  if (response.status !== 429 && !exhausted) return;

  const now = Date.now();
  const reset = Number(response.headers.get('x-ratelimit-reset')) * 1_000;
  const retryAfter = response.headers.get('retry-after');
  const retryAt = retryAfter === null ? 0 : /^\d+$/u.test(retryAfter)
    ? now + Number(retryAfter) * 1_000 : Date.parse(retryAfter);
  const validResets = [reset, retryAt].filter((value) => Number.isFinite(value) && value > now);
  const next = validResets.length === 0 ? now + DEFAULT_BACKOFF_MS : Math.max(...validResets) + RESET_MARGIN_MS;
  const until = Math.min(next, now + MAX_RESET_MS);
  retryAtByOrigin.set(origin, Math.max(retryAtByOrigin.get(origin) ?? 0, until));
}

export function jupiterRetryAfterMs(origin: string): number {
  const until = retryAtByOrigin.get(origin);
  if (until === undefined) return 0;
  const remainingMs = until - Date.now();
  if (remainingMs <= 0) {
    retryAtByOrigin.delete(origin);
    return 0;
  }
  return remainingMs;
}

export function jupiterRateLimitResponse(origin: string, traceId: string): Response | null {
  const remainingMs = jupiterRetryAfterMs(origin);
  if (remainingMs === 0) return null;
  const response = errorResponse(429, 'rate_limited', 'Jupiter is busy. Retrying shortly.', traceId);
  response.headers.set('retry-after', String(Math.ceil(remainingMs / 1_000)));
  return response;
}
