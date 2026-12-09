import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { AlertAsset } from '@/integrations/price-alerts/protocol';

/**
 * Which quick-action card is open, if any: receive, swap, or withdraw. One card host is mounted in
 * the tab shell; any screen opens a card here instead of navigating to a separate screen.
 */
export type ActionCardKind = 'receive' | 'swap' | 'withdraw' | 'return-legacy' | 'analysis' | 'market-mood' | 'price-alerts';

type ActionCardRequest =
  | { readonly kind: 'swap'; readonly token?: SwapToken }
  | { readonly kind: 'analysis'; readonly hideBalance?: boolean }
  | { readonly kind: 'price-alerts'; readonly asset?: AlertAsset; readonly mode?: 'setup' | 'manage' }
  | { readonly kind: Exclude<ActionCardKind, 'swap' | 'analysis' | 'price-alerts'> };

let current: ActionCardRequest | null = null;
const listeners = new Set<() => void>();

export function readActionCard(): ActionCardRequest | null {
  return current;
}

export function subscribeActionCard(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openActionCard(kind: ActionCardKind): void {
  publish({ kind });
}

export function openPortfolioAnalysis(hideBalance: boolean): void {
  publish({ kind: 'analysis', hideBalance });
}

export function openTokenSwap(token: SwapToken): void {
  publish({ kind: 'swap', token });
}

export function openPriceAlerts(mode: 'setup' | 'manage', asset?: AlertAsset): void {
  publish({ kind: 'price-alerts', mode, ...(asset === undefined ? {} : { asset }) });
}

function publish(request: ActionCardRequest | null): void {
  current = request;
  for (const listener of listeners) listener();
}

export function closeActionCard(): void {
  if (current === null) return;
  publish(null);
}
