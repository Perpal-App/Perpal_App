import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';

/** The bell's frame in window coordinates, so the panel grows out of it and goes back into it. */
export type PanelOrigin = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
/** One market pulse: a ticker and its move, with the market's logo when the venue has one. */
export type MarketPulse = { readonly text: string; readonly iconUrl: string | null };
export type NotificationsMarket = {
  readonly latestNews: MarketNewsArticle | null;
  readonly topGainer: MarketPulse | null;
  readonly topLoser: MarketPulse | null;
};
type State = { readonly open: boolean; readonly origin: PanelOrigin | null; readonly market: NotificationsMarket };

/**
 * The notifications panel's state, held outside React so the bell (on Home) and the panel's host (in
 * the tab shell, drawn over everything without a native modal) share it without a provider, and
 * opening it re-renders only the host.
 */
let state: State = { open: false, origin: null, market: { latestNews: null, topGainer: null, topLoser: null } };
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export function readNotificationsPanel(): State {
  return state;
}

export function subscribeNotificationsPanel(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openNotificationsPanel(origin: PanelOrigin | null): void {
  state = { ...state, open: true, origin };
  emit();
}

export function closeNotificationsPanel(): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

/** Home's live readings, kept current while it is mounted. Ignored when nothing changed. */
export function setNotificationsMarket(market: NotificationsMarket): void {
  const last = state.market;
  if (
    last.latestNews?.url === market.latestNews?.url && last.latestNews?.headline === market.latestNews?.headline &&
    last.topGainer?.text === market.topGainer?.text && last.topGainer?.iconUrl === market.topGainer?.iconUrl &&
    last.topLoser?.text === market.topLoser?.text && last.topLoser?.iconUrl === market.topLoser?.iconUrl
  ) return;
  state = { ...state, market };
  emit();
}
