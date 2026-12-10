import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  signedSolanaRpc,
  signedSolanaRpcBatch,
  SolanaRpcError,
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
// Ten transactions per batched request, a quarter second apart: forty signatures come back in four
// requests over about a second (it was ten over five), and a rate limit still backs the queue off.
const DETAIL_BATCH_SIZE = 10;
const DETAIL_BATCH_INTERVAL_MS = 250;
const DETAIL_RATE_LIMIT_COOLDOWN_MS = 2_000;
const DETAIL_BATCH_FAILURE_LIMIT = 2;
const DECODE_BATCH_SIZE = 8;
const TRANSACTION_CACHE_LIMIT = 256;
const TRANSACTION_CACHE_MS = 6 * 60 * 60_000;

type CachedTransaction = {
  readonly expiresAtMs: number;
  readonly value: ParsedWalletTransaction;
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

  const fulfilled = results.flatMap((result) => result.status === 'fulfilled' && Array.isArray(result.value) ? [result.value] : []);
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
  // Recent and older reads share one queue so a cold history cannot burst across both RPC providers.
  const readDetails = createHistoryDetailReader(input, generation);
  // Page by page, newest first, each page shown as soon as it is decoded, so the list fills in as the
  // reads land rather than all at the end. A page already in the transaction cache costs no request.
  const items: SolanaWalletActivity[] = [];
  const totals = { cacheHitCount: 0, deferredCount: 0, failureCount: 0, fetchCount: 0, missingCount: 0, rateLimitCount: 0 };
  let recentMs = 0;
  const pages = chunks(entries, DETAIL_BATCH_SIZE);
  for (let offset = 0; offset < pages.length; offset += offset === 0 ? 1 : 2) {
    const reads = pages.slice(offset, offset + (offset === 0 ? 1 : 2)).map((page) =>
      loadWalletActivity(page, input, generation, readDetails));
    // Read older pages two at a time while still publishing them newest first.
    const ordered = await Promise.all(reads);
    for (const result of ordered) {
      assertCurrent(input.signal, generation);
      totals.cacheHitCount += result.cacheHitCount;
      totals.deferredCount += result.deferredCount;
      totals.failureCount += result.failureCount;
      totals.fetchCount += result.fetchCount;
      totals.missingCount += result.missingCount;
      totals.rateLimitCount += result.rateLimitCount;
      items.push(...result.items);
      if (recentMs === 0) recentMs = performance.now() - startedAt;
      if (result.items.length > 0) input.onRecent([...items]);
    }
  }
  const failureCount = totals.failureCount;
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
      detailCacheHitCount: totals.cacheHitCount,
      detailFetchCount: totals.fetchCount,
      detailDeferredCount: totals.deferredCount,
      detailFailureCount: failureCount - totals.deferredCount,
      detailMissingCount: totals.missingCount,
      detailRateLimitCount: totals.rateLimitCount,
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
  input: WalletActivityScope & { readonly signal: AbortSignal },
  generation: number,
  readDetails: ReturnType<typeof createHistoryDetailReader>,
) {
  const { values, ...metrics } = await readDetails(entries.map((entry) => entry.signature));
  const items: SolanaWalletActivity[] = [];
  for (const group of chunks(entries, DECODE_BATCH_SIZE)) {
    assertCurrent(input.signal, generation);
    for (const { signature, blockTime } of group) {
      const transaction = values.get(signature);
      if (transaction === undefined || blockTime === null) continue;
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
  return { ...metrics, items };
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

function createHistoryDetailReader(
  input: { readonly rpcUrl: string; readonly signer: GatewayRequestSigner; readonly signal: AbortSignal },
  generation: number,
) {
  const { rpcUrl, signer, signal } = input;
  let nextRequestAt = 0;
  let failedBatches = 0;
  let pacing = Promise.resolve();
  const claimSlot = () => {
    const turn = pacing.then(async () => {
      while (nextRequestAt > performance.now() && !signal.aborted) {
        await waitForDetailSlot(Math.max(0, nextRequestAt - performance.now()), signal);
      }
      assertCurrent(signal, generation);
      nextRequestAt = performance.now() + DETAIL_BATCH_INTERVAL_MS;
    });
    pacing = turn.catch(() => undefined);
    return turn;
  };

  return async (signatures: readonly string[]) => {
    const values = new Map<string, ParsedWalletTransaction>();
    const needed: string[] = [];
    for (const signature of signatures) {
      const cached = readCachedTransaction(signature);
      if (cached === undefined) needed.push(signature);
      else values.set(signature, cached);
    }
    const cacheHitCount = values.size;
    let fetchCount = 0;
    let missingCount = 0;
    let rateLimitCount = 0;

    for (const batch of chunks(needed, DETAIL_BATCH_SIZE)) {
      if (failedBatches >= DETAIL_BATCH_FAILURE_LIMIT) break;
      await claimSlot();
      if (failedBatches >= DETAIL_BATCH_FAILURE_LIMIT) break;
      fetchCount += batch.length;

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
        failedBatches = results.every((result) => !result.ok && isHistoryRateLimited(result.error)) ? failedBatches + 1 : 0;
        results.forEach((result, index) => {
          const signature = batch[index];
          if (signature === undefined) return;
          if (result.ok && result.value?.meta != null && result.value.transaction?.message !== undefined) {
            values.set(signature, result.value);
            writeCachedTransaction(signature, result.value);
          } else if (result.ok) {
            missingCount += 1;
          } else if (isHistoryRateLimited(result.error)) {
            rateLimitCount += 1;
            nextRequestAt = performance.now() + DETAIL_RATE_LIMIT_COOLDOWN_MS;
          }
        });
      } catch (cause) {
        assertCurrent(signal, generation);
        failedBatches += 1;
        if (isHistoryRateLimited(cause)) {
          rateLimitCount += batch.length;
          nextRequestAt = performance.now() + DETAIL_RATE_LIMIT_COOLDOWN_MS;
        }
      }
    }
    return {
      cacheHitCount,
      deferredCount: needed.length - fetchCount,
      failureCount: signatures.length - values.size,
      fetchCount,
      missingCount,
      rateLimitCount,
      values,
    };
  };
}

function isHistoryRateLimited(cause: unknown): boolean {
  return cause instanceof SolanaRpcError && (cause.code === 'rate_limited' || cause.code === 'rpc_429');
}

function waitForDetailSlot(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener('abort', finish, { once: true });
  });
}

function readCachedTransaction(signature: string): ParsedWalletTransaction | undefined {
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

function writeCachedTransaction(signature: string, value: ParsedWalletTransaction): void {
  transactionCache.delete(signature);
  transactionCache.set(signature, {
    expiresAtMs: Date.now() + TRANSACTION_CACHE_MS,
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
  return typeof value === 'object' && value !== null && typeof value.signature === 'string'
    && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/u.test(value.signature)
    && typeof value.blockTime === 'number'
    && Number.isSafeInteger(value.blockTime)
    && value.blockTime > 0;
}

function assertCurrent(signal: AbortSignal, generation: number): void {
  if (signal.aborted || generation !== cacheGeneration) throw new Error('Wallet activity request cancelled.');
}
