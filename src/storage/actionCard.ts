/**
 * Which quick-action card is open, if any: receive, swap, or withdraw. One card host is mounted in
 * the tab shell; any screen opens a card here instead of navigating to a separate screen.
 */
export type ActionCardKind = 'receive' | 'swap' | 'withdraw' | 'return-legacy' | 'analysis' | 'market-mood';

let current: ActionCardKind | null = null;
const listeners = new Set<() => void>();

export function readActionCard(): ActionCardKind | null {
  return current;
}

export function subscribeActionCard(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openActionCard(kind: ActionCardKind): void {
  current = kind;
  for (const listener of listeners) listener();
}

export function closeActionCard(): void {
  if (current === null) return;
  current = null;
  for (const listener of listeners) listener();
}
