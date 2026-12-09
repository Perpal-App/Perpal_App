import { fetch } from 'expo/fetch';

export type FearGreedIndex = {
  readonly value: number;
  readonly classification: FearGreedClassification;
  readonly source: 'Alternative.me';
  readonly updatedAtMs: number;
  /**
   * The daily readings newest first, today's included, up to thirty-one. Empty from a gateway that does
   * not send them; a malformed entry is left out.
   */
  readonly history: readonly FearGreedPoint[];
  /** When the provider will publish its next reading, or `null` when it does not say. */
  readonly nextUpdateAtMs: number | null;
};

export type FearGreedPoint = {
  readonly value: number;
  readonly classification: FearGreedClassification;
  readonly atMs: number;
};

export type FearGreedClassification =
  | 'Extreme Fear'
  | 'Fear'
  | 'Neutral'
  | 'Greed'
  | 'Extreme Greed';

const CLASSIFICATIONS: readonly string[] = [
  'Extreme Fear',
  'Fear',
  'Neutral',
  'Greed',
  'Extreme Greed',
];

export async function fetchFearGreedIndex(
  url: string,
  signal: AbortSignal,
): Promise<FearGreedIndex> {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new Error(`Fear and Greed request returned HTTP ${response.status}.`);
  }

  return parseFearGreedIndex(await response.json(), Date.now());
}
/** `receivedAtMs` anchors the provider's countdown, which is given in seconds from the response. */
export function parseFearGreedIndex(value: unknown, receivedAtMs: number = Date.now()): FearGreedIndex {
  const root = record(value);
  const data = record(root.data);
  const score = data.value;
  const classification = data.value_classification;
  const updateTime = data.update_time;
  const source = root.source;
  const updatedAtMs = typeof updateTime === 'string' ? Date.parse(updateTime) : NaN;

  if (
    typeof score !== 'number' ||
    !Number.isInteger(score) ||
    score < 0 ||
    score > 100 ||
    typeof classification !== 'string' ||
    !CLASSIFICATIONS.includes(classification) ||
    source !== 'Alternative.me' ||
    !Number.isFinite(updatedAtMs)
  ) {
    throw new Error('CoinMarketCap returned invalid Fear and Greed data.');
  }

  const nextSeconds = root.next_update_seconds;
  return {
    value: score,
    classification: classification as FearGreedClassification,
    source,
    updatedAtMs,
    history: parseHistory(root.history),
    nextUpdateAtMs: typeof nextSeconds === 'number' && Number.isSafeInteger(nextSeconds) && nextSeconds >= 0
      ? receivedAtMs + nextSeconds * 1_000 : null,
  };
}

/** The history, kept newest first and one reading per instant; anything malformed is dropped. */
function parseHistory(value: unknown): readonly FearGreedPoint[] {
  if (!Array.isArray(value)) return [];
  const points: FearGreedPoint[] = [];
  for (const entry of value.slice(0, 31)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const score = item.value;
    const classification = item.value_classification;
    const atMs = typeof item.update_time === 'string' ? Date.parse(item.update_time) : NaN;
    if (
      typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100 ||
      typeof classification !== 'string' || !CLASSIFICATIONS.includes(classification) ||
      !Number.isFinite(atMs)
    ) continue;
    const last = points[points.length - 1];
    if (last !== undefined && atMs >= last.atMs) continue;
    points.push({ value: score, classification: classification as FearGreedClassification, atMs });
  }
  return points;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('CoinMarketCap returned an invalid response.');
  }

  return value as Record<string, unknown>;
}
