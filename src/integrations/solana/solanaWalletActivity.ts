import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { MAX_GATEWAY_RPC_BATCH_ENTRIES } from '@/integrations/api/gatewayProtocol';
import {
  signedSolanaRpc,
  signedSolanaRpcBatch,
} from '@/integrations/api/signedSolanaRpc';
import {
  parseSolanaWalletAction,
  type ParsedWalletTransaction,
  type SolanaWalletAction,
} from '@/integrations/solana/solanaWalletActivityParser';
import { privateIdentifier } from '@/storage/privateIdentifier';

export type SolanaWalletActivity = {
  readonly action: SolanaWalletAction;
  readonly correlationKey: string;
  readonly createdAtMs: number;
  readonly id: string;
  readonly outcome: 'success';
  /** The transaction's signature, shown and copied in its details card. Never logged. */
  readonly signature: string;
};

type SignatureEntry = {
  readonly blockTime: number | null;
  readonly err: unknown;
  readonly signature: string;
};

type WalletActivityScope = {
  readonly phoenixProgramId: string;
  readonly tradingAddress: string;
  readonly mainAddress: string;
  readonly rpcUrl: string;
  readonly usdcMint: string;
  readonly usdtMint: string;
};

type WalletActivitySnapshot = {
  readonly data: readonly SolanaWalletActivity[];
  readonly incomplete: boolean;
  readonly updatedAtMs: number;
};

const HISTORY_LIMIT = 40;
const RECENT_LIMIT = 8;
const DECODE_BATCH_SIZE = 8;
const TRANSACTION_BATCH_CONCURRENCY = 2;
const TRANSACTION_CACHE_LIMIT = 256;
const TRANSACTION_CACHE_MS = 6 * 60 * 60_000;
const MISSING_TRANSACTION_CACHE_MS = 15_000;

type CachedTransaction = {
  readonly expiresAtMs: number;
  readonly value: ParsedWalletTransaction | null;
};

// Confirmed transaction details are immutable. Signature pages remain the authority for which entries
// are current; this bounded cache only prevents re-downloading and JSON-decoding the same returned IDs.
const transactionCache = new Map<string, CachedTransaction>();
let historyCache: { readonly key: string; readonly snapshot: WalletActivitySnapshot } | null = null;
let cacheGeneration = 0;

export function clearSolanaWalletActivityCache(): void {
  cacheGeneration += 1;
  historyCache = null;
  transactionCache.clear();
}

export function readSolanaWalletActivity(input: WalletActivityScope): WalletActivitySnapshot | null {
  return historyCache?.key === historyKey(input) ? historyCache.snapshot : null;
}

function historyKey(input: WalletActivityScope): string {
  return [input.rpcUrl, input.mainAddress, input.tradingAddress, input.phoenixProgramId, input.usdcMint, input.usdtMint].join('\u0000');
}

export async function fetchSolanaWalletActivity(input: WalletActivityScope & {
  readonly onRecent: (data: readonly SolanaWalletActivity[]) => void;
  readonly signal: AbortSignal;
  readonly signer: GatewayRequestSigner;
}): Promise<WalletActivitySnapshot> {
  const startedAt = performance.now();
  const generation = cacheGeneration;
  const addresses = uniqueAddresses(input.mainAddress, input.tradingAddress);
  const results = await Promise.allSettled(addresses.map((address) =>
    signedSolanaRpc<readonly SignatureEntry[]>({
      method: 'getSignaturesForAddress',
      params: [address, { commitment: 'confirmed', limit: HISTORY_LIMIT }],
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      signal: input.signal,
    }),
  ));

  const fulfilled = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  if (fulfilled.length === 0) {
    const failed = results.find((result) => result.status === 'rejected');
    throw failed?.status === 'rejected' ? failed.reason : new Error('Wallet history is unavailable.');
  }

  const bySignature = new Map<string, SignatureEntry>();
  for (const entries of fulfilled) {
    for (const entry of entries) {
      if (validEntry(entry) && entry.err === null) bySignature.set(entry.signature, entry);
    }
  }

  const entries = [...bySignature.values()].sort((left, right) => (right.blockTime ?? 0) - (left.blockTime ?? 0));
  const recent = await loadWalletActivity(entries.slice(0, RECENT_LIMIT), input, generation);
  assertCurrent(input.signal, generation);
  if (recent.items.length > 0) input.onRecent(recent.items);
  const recentMs = performance.now() - startedAt;
  const older = await loadWalletActivity(entries.slice(RECENT_LIMIT), input, generation);
  assertCurrent(input.signal, generation);

  const failureCount = recent.failureCount + older.failureCount;
  const items = [...recent.items, ...older.items];
  const incomplete = fulfilled.length !== addresses.length || failureCount > 0;
  if (entries.length > 0 && failureCount === entries.length) {
    throw new Error('Wallet transaction details are unavailable.');
  }

  const previous = readSolanaWalletActivity(input);
  const data = incomplete && previous !== null
    ? mergeWalletActivity(previous.data, items)
    : items;
  const snapshot = { data, incomplete, updatedAtMs: Date.now() };
  historyCache = { key: historyKey(input), snapshot };

  if (__DEV__) {
    console.info('[Perpal Solana activity]', JSON.stringify({
      detailCacheHitCount: recent.cacheHitCount + older.cacheHitCount,
      detailFetchCount: recent.fetchCount + older.fetchCount,
      detailFailureCount: failureCount,
      durationMs: Math.round(performance.now() - startedAt),
      event: 'history_decoded',
      monetaryCount: items.length,
      recentMs: Math.round(recentMs),
      signatureCount: bySignature.size,
    }));
  }

  return snapshot;
}

export function mergeWalletActivity(
  previous: readonly SolanaWalletActivity[],
  latest: readonly SolanaWalletActivity[],
): readonly SolanaWalletActivity[] {
  return [...new Map([...previous, ...latest].map((item) => [item.id, item])).values()]
    .sort((left, right) => right.createdAtMs - left.createdAtMs)
    .slice(0, HISTORY_LIMIT * 2);
}

async function loadWalletActivity(
  entries: readonly SignatureEntry[],
  input: WalletActivityScope & { readonly signer: GatewayRequestSigner; readonly signal: AbortSignal },
  generation: number,
) {
  const signatures = entries.map((entry) => entry.signature);
  const transactions = await fetchTransactions(signatures, input.rpcUrl, input.signer, input.signal, generation);
  const items: SolanaWalletActivity[] = [];
  for (const group of chunks(entries, DECODE_BATCH_SIZE)) {
    await waitForWalletActivityIdle(input.signal);
    assertCurrent(input.signal, generation);
    for (const { signature, blockTime } of group) {
      const transaction = transactions.values.get(signature);
      if (transaction == null || blockTime === null) continue;
      const action = parseSolanaWalletAction({ ...input, transaction });
      if (action === null) continue;
      items.push({
        action,
        correlationKey: `solana-transaction:${privateIdentifier('solana-transaction', signature)}`,
        createdAtMs: blockTime * 1_000,
        id: privateIdentifier('solana-wallet-activity', signature),
        outcome: 'success',
        signature,
      });
    }
  }
  return { ...transactions, items };
}

export function waitForWalletActivityIdle(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    const idle = typeof requestIdleCallback === 'function';
    const handle = idle ? requestIdleCallback(finish, { timeout: 150 }) : setTimeout(finish, 0);
    const cancel = () => {
      if (idle) cancelIdleCallback(handle as number);
      else clearTimeout(handle);
      finish();
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function fetchTransactions(
  signatures: readonly string[],
  rpcUrl: string,
  signer: GatewayRequestSigner,
  signal: AbortSignal,
  generation: number,
): Promise<{
  readonly cacheHitCount: number;
  readonly failureCount: number;
  readonly fetchCount: number;
  readonly values: ReadonlyMap<string, ParsedWalletTransaction | null>;
}> {
  const values = new Map<string, ParsedWalletTransaction | null>();
  const missing: string[] = [];
  let cacheHitCount = 0;
  let failureCount = 0;
  for (const signature of signatures) {
    const cached = readCachedTransaction(signature);
    if (cached === undefined) missing.push(signature);
    else {
      cacheHitCount += 1;
      values.set(signature, cached);
      if (cached === null) failureCount += 1;
    }
  }
  const batches = chunks(missing, MAX_GATEWAY_RPC_BATCH_ENTRIES);
  let nextBatch = 0;

  const worker = async () => {
    while (nextBatch < batches.length) {
      assertCurrent(signal, generation);
      const batch = batches[nextBatch];
      nextBatch += 1;
      if (batch === undefined) return;

      try {
        const results = await signedSolanaRpcBatch<ParsedWalletTransaction | null>({
          requests: batch.map((signature) => ({
            method: 'getTransaction',
            params: [signature, {
              commitment: 'confirmed',
              encoding: 'jsonParsed',
              maxSupportedTransactionVersion: 0,
            }],
          })),
          rpcUrl,
          signer,
          signal,
        });
        assertCurrent(signal, generation);
        results.forEach((result, index) => {
          const signature = batch[index];
          if (signature === undefined) return;
          if (result.ok) {
            values.set(signature, result.value);
            writeCachedTransaction(signature, result.value);
            if (result.value === null) failureCount += 1;
          } else failureCount += 1;
        });
      } catch {
        assertCurrent(signal, generation);
        failureCount += batch.length;
      }
    }
  };

  await Promise.all(Array.from(
    { length: Math.min(TRANSACTION_BATCH_CONCURRENCY, batches.length) },
    worker,
  ));

  return {
    cacheHitCount,
    failureCount,
    fetchCount: missing.length,
    values,
  };
}

function readCachedTransaction(signature: string): ParsedWalletTransaction | null | undefined {
  const cached = transactionCache.get(signature);
  if (cached === undefined) return undefined;
  if (cached.expiresAtMs <= Date.now()) {
    transactionCache.delete(signature);
    return undefined;
  }
  // Move to the end so eviction is access-ordered rather than insertion-ordered.
  transactionCache.delete(signature);
  transactionCache.set(signature, cached);
  return cached.value;
}

function writeCachedTransaction(signature: string, value: ParsedWalletTransaction | null): void {
  transactionCache.delete(signature);
  transactionCache.set(signature, {
    expiresAtMs: Date.now() + (
      value === null ? MISSING_TRANSACTION_CACHE_MS : TRANSACTION_CACHE_MS
    ),
    value,
  });
  while (transactionCache.size > TRANSACTION_CACHE_LIMIT) {
    const oldest = transactionCache.keys().next().value as string | undefined;
    if (oldest === undefined) return;
    transactionCache.delete(oldest);
  }
}

function chunks<T>(values: readonly T[], size: number): readonly (readonly T[])[] {
  const output: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    output.push(values.slice(index, index + size));
  }
  return output;
}

function uniqueAddresses(
  mainAddress: string,
  tradingAddress: string,
): readonly string[] {
  return tradingAddress.length === 0 || mainAddress === tradingAddress
    ? [mainAddress]
    : [mainAddress, tradingAddress];
}

function validEntry(value: SignatureEntry): boolean {
  return typeof value.signature === 'string'
    && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u.test(value.signature)
    && typeof value.blockTime === 'number'
    && Number.isSafeInteger(value.blockTime)
    && value.blockTime > 0;
}

function assertCurrent(signal: AbortSignal, generation: number): void {
  if (signal.aborted || generation !== cacheGeneration) throw new Error('Wallet activity request cancelled.');
}
