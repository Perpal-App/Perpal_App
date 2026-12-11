type ActivityKind = 'perps' | 'swap' | 'wallet';

export type ConfirmedPhoenixPositionEvent = {
  readonly action: 'open' | 'close';
  readonly side: 'long' | 'short';
  readonly symbol: string;
  readonly subaccountIndex: number;
  readonly slot: number;
  readonly observedAtMs: number;
};

const revisions = new Map<string, number>();
const positionEvents = new Map<string, readonly ConfirmedPhoenixPositionEvent[]>();
const NO_POSITIONS: readonly ConfirmedPhoenixPositionEvent[] = [];
const listeners = new Set<() => void>();
const MAX_SCOPES = 16;
let lastRevision = 0;

export function publishConfirmedPortfolioActivity(account: string, kind: ActivityKind, position?: ConfirmedPhoenixPositionEvent): void {
  const key = `${kind}:${account}`;
  if (position !== undefined && kind === 'perps') {
    const events = positionEvents.get(key) ?? NO_POSITIONS;
    if (!events.some((event) => event.slot === position.slot && event.action === position.action && event.symbol === position.symbol &&
      event.subaccountIndex === position.subaccountIndex && event.side === position.side)) {
      positionEvents.set(key, [position, ...events].slice(0, 24));
    }
  }
  const revision = Math.max(Date.now(), lastRevision + 1);
  lastRevision = revision;
  revisions.delete(key);
  revisions.set(key, revision);
  const oldest = revisions.keys().next().value;
  if (revisions.size > MAX_SCOPES && oldest !== undefined) {
    revisions.delete(oldest);
    positionEvents.delete(oldest);
  }
  for (const listener of listeners) listener();
}

export function readConfirmedPhoenixPositions(account: string | null): readonly ConfirmedPhoenixPositionEvent[] {
  return account === null ? NO_POSITIONS : positionEvents.get(`perps:${account}`) ?? NO_POSITIONS;
}

export function readConfirmedPortfolioActivity(account: string | null, kind: ActivityKind): number {
  return account === null ? 0 : revisions.get(`${kind}:${account}`) ?? 0;
}

export function subscribeConfirmedPortfolioActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
