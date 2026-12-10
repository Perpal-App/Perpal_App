import {
  ConfigurationError,
  resolveFearGreedUrl,
  type WorkerEnv,
} from './env';
import { isOriginAllowed, readBoundedText } from './http';

import { PublicReadCache } from './publicReadCache';

const sentimentReads = new PublicReadCache<ReturnType<typeof normalizeFearGreed>>(60_000);

export const FEAR_GREED_PATH = '/v1/sentiment/fear-greed';

// Thirty-one daily readings (today and the thirty days before it) come to about 4 KB.
const MAX_RESPONSE_BYTES = 16 * 1024;
/** Readings kept: today, yesterday, a week and a month back, and the 30-day line between them. */
const MAX_HISTORY = 31;
/** The provider updates once a day; anything beyond two days is not a countdown to trust. */
const MAX_NEXT_UPDATE_SECONDS = 2 * 24 * 60 * 60;
const UPSTREAM_TIMEOUT_MS = 5_000;
const JSON_HEADERS = {
  'cache-control': 'public, max-age=300, s-maxage=900',
  'content-type': 'application/json',
} as const;

export type FearGreedRouteResult = {
  readonly response: Response;
  readonly outcome: 'ok' | 'error' | 'rejected';
  readonly upstreamMs?: number;
};

export async function handleFearGreedRequest(
  request: Request,
  env: WorkerEnv,
  traceId: string,
): Promise<FearGreedRouteResult> {
  if (!isOriginAllowed(request, [])) {
    return result(errorResponse(403, 'origin_not_allowed', traceId), 'rejected');
  }

  if (request.method !== 'GET') {
    return result(errorResponse(405, 'method_not_allowed', traceId), 'rejected');
  }

  if (env.GLOBAL_RATE_LIMITER === undefined) {
    return result(errorResponse(503, 'rate_limit_unavailable', traceId), 'error');
  }

  const rateLimit = await env.GLOBAL_RATE_LIMITER.limit({
    key: `mainnet:${FEAR_GREED_PATH}`,
  });

  if (!rateLimit.success) {
    return result(errorResponse(429, 'rate_limited', traceId), 'rejected');
  }

  const started = performance.now();
  try {
    const url = resolveFearGreedUrl(env);
    const normalized = await sentimentReads.get(String(url), async (caller) => {
      const signal = AbortSignal.any([caller, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]);
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`Sentiment provider returned HTTP ${response.status}.`);
      }
      const read = await readBoundedText(response, MAX_RESPONSE_BYTES, signal);
      if (!read.ok) throw new Error('Sentiment provider returned an oversized response.');
      return normalizeFearGreed(JSON.parse(read.body) as unknown);
    }, request.signal);
    return result(
      new Response(JSON.stringify(normalized), { status: 200, headers: JSON_HEADERS }),
      'ok',
      performance.now() - started,
    );
  } catch (cause) {
    const misconfigured = cause instanceof ConfigurationError;
    return result(
      errorResponse(
        misconfigured ? 503 : 502,
        misconfigured ? 'gateway_misconfigured' : 'sentiment_unavailable',
        traceId,
      ),
      'error',
      performance.now() - started,
    );
  }
}

type NormalizedReading = {
  readonly update_time: string;
  readonly value: number;
  readonly value_classification: string;
};

/**
 * The latest reading (`data`, unchanged for older app builds), the daily history newest first, and the
 * seconds until the provider's next update. The latest reading fails closed; a malformed history entry is
 * dropped rather than failing the whole response, and the history stays newest first and one per day.
 */
function normalizeFearGreed(value: unknown): {
  readonly data: NormalizedReading;
  readonly history: readonly NormalizedReading[];
  readonly next_update_seconds: number | null;
  readonly source: 'Alternative.me';
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Sentiment provider returned an invalid response.');
  }
  const root = value as Record<string, unknown>;
  const entries = Array.isArray(root.data) ? root.data : [];
  const latest = reading(entries[0]);
  if (latest === null) throw new Error('Sentiment provider returned an invalid response.');
  const history: NormalizedReading[] = [];
  let previous = Number.POSITIVE_INFINITY;
  for (const entry of entries.slice(0, MAX_HISTORY)) {
    const next = reading(entry);
    if (next === null) continue;
    const at = Date.parse(next.update_time);
    if (at >= previous) continue;
    previous = at;
    history.push(next);
  }
  const first = entries[0] as Record<string, unknown>;
  const until = typeof first.time_until_update === 'string' ? Number(first.time_until_update) : NaN;
  return {
    data: latest,
    history,
    next_update_seconds: Number.isSafeInteger(until) && until >= 0 && until <= MAX_NEXT_UPDATE_SECONDS ? until : null,
    source: 'Alternative.me',
  };
}

function reading(entry: unknown): NormalizedReading | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  const score = typeof record.value === 'string' ? Number(record.value) : NaN;
  const timestamp = typeof record.timestamp === 'string' ? Number(record.timestamp) : NaN;
  if (
    !Number.isInteger(score) || score < 0 || score > 100 ||
    typeof record.value_classification !== 'string' ||
    record.value_classification.length === 0 || record.value_classification.length > 32 ||
    !Number.isSafeInteger(timestamp) || timestamp <= 0
  ) {
    return null;
  }
  return {
    update_time: new Date(timestamp * 1_000).toISOString(),
    value: score,
    value_classification: record.value_classification,
  };
}

function result(
  response: Response,
  outcome: FearGreedRouteResult['outcome'],
  upstreamMs?: number,
): FearGreedRouteResult {
  return {
    response,
    outcome,
    ...(upstreamMs === undefined ? {} : { upstreamMs }),
  };
}

function errorResponse(status: number, code: string, traceId: string): Response {
  return new Response(
    JSON.stringify({
      error: { code, message: 'Fear and Greed data is unavailable.' },
      traceId,
    }),
    { status, headers: { ...JSON_HEADERS, 'cache-control': 'no-store' } },
  );
}
