import { fetch } from 'expo/fetch';

import { EVENTS_ONLY_VIEW } from '@/integrations/market-data/eventsFeedProtocol';
import { parseEvent, type MajorFinanceEvent } from '@/integrations/market-data/marketBriefing';
import { readHomeEvent, saveHomeEvent } from '@/storage/homeEvent';

export const HOME_EVENTS_REFRESH_MS = 5 * 60_000;
const listeners = new Set<() => void>();
let state: { url: string; events: readonly MajorFinanceEvent[] | undefined; readAt: number } | undefined;
let pending: { url: string; controller: AbortController; request: Promise<boolean> } | undefined;

export function subscribeHomeEvents(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readHomeEvents(url: string): readonly MajorFinanceEvent[] | undefined {
  return state?.url === url ? state.events : undefined;
}

export function warmHomeEvents(url: string): Promise<boolean> {
  if (url.length === 0) return Promise.resolve(false);
  if (pending?.url === url) return pending.request;
  pending?.controller.abort();
  if (state?.url === url && Date.now() - state.readAt < HOME_EVENTS_REFRESH_MS) return Promise.resolve(true);
  if (state?.url !== url) {
    const event = readHomeEvent(url);
    state = { url, events: event === null ? undefined : [event], readAt: 0 };
    listeners.forEach((listener) => listener());
  }

  const requestUrl = new URL(url);
  requestUrl.searchParams.set('view', EVENTS_ONLY_VIEW);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  const request = (async () => {
    try {
      const response = await fetch(requestUrl.toString(), { headers: { accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) return false;
      const payload = await response.json() as { events?: unknown; fetchedAtMs?: unknown };
      const now = Date.now();
      const fetchedAtMs = payload.fetchedAtMs;
      if (!Array.isArray(payload.events) || payload.events.length > 40 || typeof fetchedAtMs !== 'number' ||
          !Number.isSafeInteger(fetchedAtMs) || Math.abs(now - fetchedAtMs) > 15 * 60_000 ||
          state?.url !== url || pending?.controller !== controller) return false;
      const events = payload.events.map(parseEvent).filter((event) => event.scheduledAtMs > now)
        .sort((left, right) => left.scheduledAtMs - right.scheduledAtMs);
      state = { url, events, readAt: now };
      saveHomeEvent(url, fetchedAtMs, events[0] ?? null);
      listeners.forEach((listener) => listener());
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  })();
  pending = { url, controller, request };
  void request.then(() => { if (pending?.request === request) pending = undefined; });
  return request;
}
