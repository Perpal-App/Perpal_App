import { createMMKV } from 'react-native-mmkv';

import { parseEvent, type MajorFinanceEvent } from '@/integrations/market-data/marketBriefing';

const KEY = 'next.v1';
const MAX_AGE_MS = 24 * 60 * 60_000;
let storage: ReturnType<typeof createMMKV> | undefined;

function getStorage() {
  return storage ??= createMMKV({ id: 'perpal.home-calendar', compareBeforeSet: true });
}

export function readHomeEvent(url: string, now = Date.now()): MajorFinanceEvent | null {
  try {
    const raw = getStorage().getString(KEY);
    if (raw === undefined || raw.length > 1_000) return null;
    const saved = JSON.parse(raw) as { url?: unknown; fetchedAtMs?: unknown; event?: unknown };
    if (saved.url !== url || typeof saved.fetchedAtMs !== 'number' || !Number.isSafeInteger(saved.fetchedAtMs) ||
        saved.fetchedAtMs > now || now - saved.fetchedAtMs > MAX_AGE_MS) return null;
    const event = parseEvent(saved.event);
    return event.scheduledAtMs > now ? event : null;
  } catch {
    return null;
  }
}

export function saveHomeEvent(url: string, fetchedAtMs: number, event: MajorFinanceEvent | null): void {
  try {
    if (event === null) getStorage().remove(KEY);
    else getStorage().set(KEY, JSON.stringify({ url, fetchedAtMs, event }));
  } catch {
    // The in-memory calendar still serves Home if storage is unavailable.
  }
}
