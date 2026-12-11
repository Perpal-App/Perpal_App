import { createMMKV } from 'react-native-mmkv';

import { privateIdentifier } from '@/storage/privateIdentifier';

let storage: ReturnType<typeof createMMKV> | undefined;
function stats() {
  storage ??= createMMKV({ id: 'perpal.profile-stats.v1', compareBeforeSet: true, recoveryStrategy: 'discard-on-error' });
  return storage;
}
function tradesKey(account: string) {
  return 'trades.' + privateIdentifier('profile-trades', account);
}

/** Records when this account first signed in on this installation. */
export function readOrRecordProfileJoin(account: string, signedInAt = Date.now()): number | null {
  const key = 'joined.' + privateIdentifier('profile-joined', account);
  try {
    const store = stats();
    const saved = store.getNumber(key);
    if (saved !== undefined && saved > 0 && Number.isFinite(new Date(saved).getTime())) {
      return saved;
    }

    store.set(key, signedInAt);
    return signedInAt;
  } catch {
    return null;
  }
}

/** The account's filled-trade count as last read, so Profile shows it at once; `null` if never read. */
export function readTradeCount(account: string): number | null {
  try {
    const value = stats().getNumber(tradesKey(account));
    return value === undefined || !Number.isSafeInteger(value) || value < 0 ? null : value;
  } catch {
    return null;
  }
}

export function saveTradeCount(account: string, count: number): void {
  if (!Number.isSafeInteger(count) || count < 0) return;
  try {
    stats().set(tradesKey(account), count);
  } catch {
    // The current count is still available for this session.
  }
}
