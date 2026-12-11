import {
  fetchFreshPhoenixPortfolio,
  fetchPhoenixPortfolio,
  type PhoenixAccountSnapshot,
  type PhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolio';

export type PhoenixPortfolioStoreSnapshot = {
  readonly data: PhoenixPortfolioSnapshot | null;
  readonly status: 'error' | 'loading' | 'ready' | 'stale';
  readonly updatedAtMs: number;
  readonly waitingForConfirmedBalance?: boolean;
};

const EMPTY: PhoenixPortfolioStoreSnapshot = {
  data: null,
  status: 'loading',
  updatedAtMs: 0,
};
const snapshots = new Map<string, PhoenixPortfolioStoreSnapshot>();
const listeners = new Map<string, Set<() => void>>();
const generations = new Map<string, number>();
const minimumSlots = new Map<string, number>();

/** One account snapshot shared by Home, Portfolio, market tickets, and background settlement. */
export function readPhoenixPortfolioSnapshot(
  apiOrigin: string,
  account: string,
): PhoenixPortfolioStoreSnapshot {
  return snapshots.get(key(apiOrigin, account)) ?? EMPTY;
}

export function subscribePhoenixPortfolioSnapshot(
  apiOrigin: string,
  account: string,
  listener: () => void,
): () => void {
  const id = key(apiOrigin, account);
  const subscribers = listeners.get(id) ?? new Set<() => void>();
  subscribers.add(listener);
  listeners.set(id, subscribers);
  return () => {
    subscribers.delete(listener);
    if (subscribers.size === 0) listeners.delete(id);
  };
}

export function publishPhoenixPortfolioSnapshot(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly snapshot: PhoenixPortfolioSnapshot;
}): void {
  const id = key(input.apiOrigin, input.account);
  if (!isCurrentSlot(id, input.snapshot.sourceSlot)) return;
  // Direct authoritative publications supersede every refresh that started before them.
  generations.set(id, (generations.get(id) ?? 0) + 1);
  write(id, {
    data: input.snapshot,
    status: 'ready',
    updatedAtMs: Date.now(),
  });
}

/** Publishes a lightweight account read immediately while retaining the latest position/order arrays. */
export function publishPhoenixAccountSnapshot(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly snapshot: PhoenixAccountSnapshot;
}): PhoenixPortfolioSnapshot | null {
  const id = key(input.apiOrigin, input.account);
  if (!isCurrentSlot(id, input.snapshot.sourceSlot)) return null;
  return writeAccountSnapshot(id, input.snapshot, true);
}

/**
 * Fetches and publishes one account snapshot, with stale-request rejection.
 *
 * A forced post-deposit read advances the account generation. A cached poll already in flight may still
 * resolve, but it cannot overwrite the forced result—the exact race that kept a ticket on its old zero
 * balance after the low-level REST cache had been cleared.
 */
export async function refreshPhoenixPortfolioSnapshot(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly forceNetwork?: boolean;
  readonly minimumSlot?: number;
  readonly signal?: AbortSignal;
}): Promise<PhoenixPortfolioSnapshot> {
  const id = key(input.apiOrigin, input.account);
  if (input.minimumSlot !== undefined && input.minimumSlot > (minimumSlots.get(id) ?? 0)) {
    minimumSlots.set(id, input.minimumSlot);
  }
  const currentGeneration = generations.get(id) ?? 0;
  const generation = input.forceNetwork === true ? currentGeneration + 1 : currentGeneration;
  if (input.forceNetwork === true || !generations.has(id)) generations.set(id, generation);
  const previous = snapshots.get(id) ?? EMPTY;
  if (previous.data === null) write(id, {
    ...previous, status: 'loading', waitingForConfirmedBalance: minimumSlots.has(id),
  });
  else if (!isCurrentSlot(id, previous.data.sourceSlot) && previous.waitingForConfirmedBalance !== true) {
    write(id, { ...previous, status: 'stale', waitingForConfirmedBalance: true });
  }

  try {
    const loader = input.forceNetwork === true
      ? fetchFreshPhoenixPortfolio
      : fetchPhoenixPortfolio;
    const snapshot = await loader(
      input.apiOrigin,
      input.account,
      input.signal,
      (accountSnapshot) => {
        if (input.signal?.aborted !== true && generations.get(id) === generation &&
            isCurrentSlot(id, accountSnapshot.sourceSlot)) {
          // Same refresh generation: publish useful account figures now, then allow the complete result
          // to replace only the retained position/order arrays when they finish.
          writeAccountSnapshot(id, accountSnapshot, false);
        }
      },
    );
    if (!isCurrentSlot(id, snapshot.sourceSlot)) throw new Error('Phoenix is still updating the account.');
    if (input.signal?.aborted !== true && generations.get(id) === generation) {
      publishPhoenixPortfolioSnapshot({
        account: input.account,
        apiOrigin: input.apiOrigin,
        snapshot,
      });
    }
    return snapshot;
  } catch (cause) {
    if (input.signal?.aborted !== true && generations.get(id) === generation) {
      const latest = snapshots.get(id) ?? previous;
      write(id, {
        ...latest,
        status: latest.data === null ? 'error' : 'stale',
      });
    }
    throw cause;
  }
}

export function clearPhoenixPortfolioSnapshot(apiOrigin: string, account: string): void {
  const id = key(apiOrigin, account);
  generations.set(id, (generations.get(id) ?? 0) + 1);
  snapshots.delete(id);
  minimumSlots.delete(id);
  emit(id);
}

function isCurrentSlot(id: string, slot: number | undefined): boolean {
  const latest = Math.max(minimumSlots.get(id) ?? 0, snapshots.get(id)?.data?.sourceSlot ?? 0);
  return (slot ?? 0) >= latest;
}

function writeAccountSnapshot(
  id: string,
  account: PhoenixAccountSnapshot,
  advanceGeneration: boolean,
): PhoenixPortfolioSnapshot {
  if (advanceGeneration) {
    // A credited account-only result must not be regressed by a request started before it.
    generations.set(id, (generations.get(id) ?? 0) + 1);
  }
  const previous = snapshots.get(id)?.data;
  const snapshot: PhoenixPortfolioSnapshot = {
    ...account,
    positions: previous?.positions ?? [],
    orders: previous?.orders ?? [],
  };
  write(id, { data: snapshot, status: 'ready', updatedAtMs: Date.now() });
  return snapshot;
}

function write(id: string, snapshot: PhoenixPortfolioStoreSnapshot): void {
  snapshots.set(id, snapshot);
  emit(id);
}

function emit(id: string): void {
  for (const listener of listeners.get(id) ?? []) listener();
}

function key(apiOrigin: string, account: string): string {
  return `${apiOrigin}\u0000${account}`;
}
