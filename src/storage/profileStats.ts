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

/** The account's filled-trade count as last read, so Profile shows it at once; `null` if never read. */
export function readTradeCount(account: string): number | null {
  const value = stats().getNumber(tradesKey(account));
  return value === undefined || !Number.isSafeInteger(value) || value < 0 ? null : value;
}

export function saveTradeCount(account: string, count: number): void {
  if (Number.isSafeInteger(count) && count >= 0) stats().set(tradesKey(account), count);
}
