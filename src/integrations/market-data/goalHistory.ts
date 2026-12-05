import { fetch } from 'expo/fetch';

import {
  GOAL_HISTORY_DAY_MS, GOAL_HISTORY_DAYS, GOAL_HISTORY_PATH,
  type GoalHistory, type GoalHistoryPoint,
} from '@/integrations/market-data/goalHistoryProtocol';

const CACHE_AGE_MS = 15 * 60_000;
let cache: { readonly origin: string; readonly data: GoalHistory; readonly fetchedAtMs: number } | null = null;

export async function fetchGoalHistory(origin: string, signal: AbortSignal): Promise<GoalHistory> {
  if (cache?.origin === origin && Date.now() - cache.fetchedAtMs < CACHE_AGE_MS) return cache.data;
  const response = await fetch(new URL(GOAL_HISTORY_PATH, origin).toString(), {
    headers: { accept: 'application/json' }, signal,
  });
  if (!response.ok) throw new Error('Historical SOL prices are unavailable.');
  const data = parseHistory(await response.json());
  if (!signal.aborted) cache = { origin, data, fetchedAtMs: Date.now() };
  return data;
}

function parseHistory(value: unknown): GoalHistory {
  const data = value as Partial<GoalHistory> | null;
  if (data?.asset !== 'SOL' || data.source !== 'CoinGecko' || !validPoint(data.start) || !validPoint(data.end) ||
      Math.abs(data.end.atMs - data.start.atMs - GOAL_HISTORY_DAYS * GOAL_HISTORY_DAY_MS) > 2 * 3_600_000 ||
      data.end.atMs > Date.now() + 60_000 || Date.now() - data.end.atMs > 7 * 3_600_000) {
    throw new Error('Historical SOL prices are unavailable.');
  }
  return { asset: data.asset, source: data.source, start: data.start, end: data.end };
}

function validPoint(value: GoalHistoryPoint | undefined): value is GoalHistoryPoint {
  return value != null && Number.isSafeInteger(value.atMs) && value.atMs > 0 && typeof value.priceUsd === 'string' &&
    /^\d{1,9}\.\d{8}$/u.test(value.priceUsd) && value.priceUsd !== '0.00000000';
}
