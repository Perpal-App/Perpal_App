import type { TokenPriceBatch } from '@/integrations/market-data/tokenPrices';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import type { WalletBalance, WalletBalances } from '@/features/account/hooks/useWalletBalances';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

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
const confirmationSlots = new Map<string, number>();
const refreshListeners = new Set<(address: string) => void>();
type RawBalance = Omit<WalletBalance, 'valuation'>;
type WalletRead = {
  readonly controller: AbortController;
  readonly pending: Promise<RawBalance>;
  observers: number;
};
const walletReads = new WeakMap<GatewayRequestSigner, Map<string, WalletRead>>();
export const sharedWalletData: { pricing: TokenPriceBatch | null; metadata: TokenMetadataMap } = {
  pricing: null,
  metadata: new Map(),
};

export async function joinWalletBalanceRead(
  signer: GatewayRequestSigner,
  key: string,
  signal: AbortSignal,
  load: (signal: AbortSignal) => Promise<RawBalance>,
): Promise<RawBalance> {
  if (signal.aborted) throw new Error('Wallet balance read cancelled.');
  const reads = walletReads.get(signer) ?? new Map<string, WalletRead>();
  walletReads.set(signer, reads);
  let read = reads.get(key);
  if (read === undefined) {
    const controller = new AbortController();
    const pending = load(controller.signal);
    read = { controller, pending, observers: 0 };
    reads.set(key, read);
    const finish = () => { if (reads.get(key)?.pending === pending) reads.delete(key); };
    void pending.then(finish, finish);
  }
  read.observers++;
  let cancel = () => {};
  try {
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(new Error('Wallet balance read cancelled.'));
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
    });
    return await Promise.race([read.pending, cancelled]);
  } finally {
    signal.removeEventListener('abort', cancel);
    read.observers--;
    if (signal.aborted && read.observers === 0 && reads.get(key) === read) {
      reads.delete(key);
      read.controller.abort();
    }
  }
}

export function requestWalletBalanceRefresh(address: string, confirmedSlot?: number): void {
  if (confirmedSlot !== undefined) {
    if (confirmedSlot <= confirmedWalletBalanceSlot(address)) return;
    confirmationSlots.delete(address);
    confirmationSlots.set(address, confirmedSlot);
    const oldest = confirmationSlots.keys().next().value;
    if (confirmationSlots.size > CACHE_LIMIT && oldest !== undefined) confirmationSlots.delete(oldest);
  }
  const cached = walletCache.get(address);
  if (cached !== undefined) walletCache.set(address, { ...cached, atMs: 0 });
  for (const listener of refreshListeners) listener(address);
}

export function minimumWalletBalanceSlot(address: string): number {
  return Math.max(confirmedWalletBalanceSlot(address), walletCache.get(address)?.wallet.slot ?? 0);
}

export function confirmedWalletBalanceSlot(address: string): number {
  return confirmationSlots.get(address) ?? 0;
}

export function subscribeWalletBalanceRefresh(listener: (address: string) => void): () => void {
  refreshListeners.add(listener);
  return () => { refreshListeners.delete(listener); };
}

export function rememberWallet(wallet: WalletBalance | null): WalletBalance | null {
  if (wallet === null) return null;
  const address = wallet.ownerAddress;
  const previous = walletCache.get(address)?.wallet ?? null;
  if (wallet.slot < minimumWalletBalanceSlot(address) ||
      (previous?.slot === wallet.slot && previous.observedAtMs > wallet.observedAtMs)) return previous;
  walletCache.delete(address);
  walletCache.set(address, { wallet, atMs: wallet.observedAtMs });
  while (walletCache.size > CACHE_LIMIT) {
    const oldest = walletCache.keys().next().value;
    if (oldest === undefined) break;
    walletCache.delete(oldest);
  }
  if (previous !== null && wallet.slot > previous.slot &&
      (wallet.solLamports !== previous.solLamports || holdingsChanged(previous, wallet))) {
    publishConfirmedPortfolioActivity(address, 'wallet');
  }
  return wallet;
}

function holdingsChanged(previous: WalletBalance, next: WalletBalance): boolean {
  if (previous.holdings.length !== next.holdings.length) return true;
  const amounts = new Map(previous.holdings.map(({ mint, baseUnits }) => [mint, baseUnits]));
  return next.holdings.some(({ mint, baseUnits }) => amounts.get(mint) !== baseUnits);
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

