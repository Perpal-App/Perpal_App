import type { TokenPriceBatch } from '@/integrations/market-data/tokenPrices';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import type { WalletBalance, WalletBalances } from '@/features/account/hooks/useWalletBalances';

/** A handful of wallets at most: the main and trading wallets, and the previous pair after a switch. */
const CACHE_LIMIT = 4;

/**
 * The last balance read for each wallet, shared by every caller of this hook in the session.
 *
 * Home, Portfolio, and each action card mount their own copy of the hook. Without this, opening the
 * Send card started from nothing and showed "Checking available funds" while it fetched balances Home
 * had read seconds earlier. Now a new caller starts from the last read at once and refreshes behind
 * it on the usual schedule. Memory only and bounded; never persisted, and keyed by wallet address so a
 * different wallet never sees another's figures.
 */
const walletCache = new Map<string, { readonly wallet: WalletBalance; readonly atMs: number }>();
const refreshListeners = new Set<(address: string) => void>();
export const sharedWalletData: { pricing: TokenPriceBatch | null; metadata: TokenMetadataMap } = {
  pricing: null,
  metadata: new Map(),
};

export function requestWalletBalanceRefresh(address: string): void {
  const cached = walletCache.get(address);
  if (cached !== undefined) walletCache.set(address, { ...cached, atMs: 0 });
  for (const listener of refreshListeners) listener(address);
}

export function subscribeWalletBalanceRefresh(listener: (address: string) => void): () => void {
  refreshListeners.add(listener);
  return () => { refreshListeners.delete(listener); };
}

export function rememberWallet(address: string | null, wallet: WalletBalance | null, atMs: number): void {
  if (address === null || wallet === null) return;
  walletCache.delete(address);
  walletCache.set(address, { wallet, atMs });
  while (walletCache.size > CACHE_LIMIT) {
    const oldest = walletCache.keys().next().value;
    if (oldest === undefined) break;
    walletCache.delete(oldest);
  }
}

/** The cached balances for this pair of wallets, only when every requested wallet has a read. */
export function cachedBalances(
  tradingAddress: string | null,
  mainAddress: string | null,
): { readonly balances: WalletBalances; readonly atMs: number } | null {
  if (tradingAddress === null && mainAddress === null) return null;
  const trading = tradingAddress === null ? null : walletCache.get(tradingAddress);
  const main = mainAddress === null ? null : walletCache.get(mainAddress);
  if (trading === undefined || main === undefined) return null;
  return {
    balances: {
      tradingWallet: trading?.wallet ?? null,
      mainWallet: main?.wallet ?? null,
      tokenMetadata: sharedWalletData.metadata,
    },
    atMs: Math.min(trading?.atMs ?? Infinity, main?.atMs ?? Infinity),
  };
}

