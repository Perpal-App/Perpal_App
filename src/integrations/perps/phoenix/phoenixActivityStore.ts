import {
  mergePhoenixActivity,
  type PhoenixActivity,
} from '@/integrations/perps/phoenix/phoenixActivity';

export type PhoenixActivitySnapshot = {
  readonly data: PhoenixActivity | null;
  readonly status: 'error' | 'loading' | 'ready' | 'stale';
  readonly updatedAtMs: number;
};

const EMPTY_SNAPSHOT: PhoenixActivitySnapshot = {
  data: null,
  status: 'loading',
  updatedAtMs: 0,
};

const snapshots = new Map<string, PhoenixActivitySnapshot>();
const listeners = new Map<string, Set<() => void>>();

export function readPhoenixActivitySnapshot(
  apiOrigin: string,
  account: string,
): PhoenixActivitySnapshot {
  return snapshots.get(snapshotKey(apiOrigin, account)) ?? EMPTY_SNAPSHOT;
}

export function subscribePhoenixActivitySnapshot(
  apiOrigin: string,
  account: string,
  listener: () => void,
): () => void {
  const key = snapshotKey(apiOrigin, account);
  const subscribers = listeners.get(key) ?? new Set<() => void>();
  subscribers.add(listener);
  listeners.set(key, subscribers);
  return () => {
    subscribers.delete(listener);
    if (subscribers.size === 0) listeners.delete(key);
  };
}

export function publishPhoenixActivitySnapshot(input: {
  readonly account: string;
  readonly activity: PhoenixActivity;
  readonly apiOrigin: string;
}): void {
  const key = snapshotKey(input.apiOrigin, input.account);
  const previous = snapshots.get(key)?.data;
  const data = previous === null || previous === undefined
    ? input.activity
    : mergePhoenixActivity(previous, input.activity);
  write(key, {
    data,
    status: data.incomplete ? 'stale' : 'ready',
    updatedAtMs: Date.now(),
  });
}

export function markPhoenixActivityUnavailable(input: {
  readonly account: string;
  readonly apiOrigin: string;
}): void {
  const key = snapshotKey(input.apiOrigin, input.account);
  const previous = snapshots.get(key) ?? EMPTY_SNAPSHOT;
  if (previous.status === 'error' || (previous.status === 'stale' && previous.data?.tradesComplete === false)) return;
  write(key, {
    ...previous,
    data: previous.data === null ? null : { ...previous.data, tradesComplete: false },
    status: previous.data !== null ? 'stale' : 'error',
  });
}

export function clearPhoenixActivitySnapshot(
  apiOrigin: string,
  account: string,
): void {
  const key = snapshotKey(apiOrigin, account);
  if (!snapshots.delete(key)) return;
  emit(key);
}

function write(key: string, snapshot: PhoenixActivitySnapshot): void {
  snapshots.set(key, snapshot);
  emit(key);
}

function emit(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

function snapshotKey(apiOrigin: string, account: string): string {
  return `${apiOrigin}\u0000${account}`;
}
