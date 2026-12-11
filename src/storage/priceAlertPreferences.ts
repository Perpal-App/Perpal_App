import { createMMKV } from 'react-native-mmkv';

import { privateIdentifier } from '@/storage/privateIdentifier';

let storage: ReturnType<typeof createMMKV> | undefined;
function preferences() {
  storage ??= createMMKV({ id: 'perpal.price-alerts.v1', compareBeforeSet: true, recoveryStrategy: 'discard-on-error' });
  return storage;
}

function pushKey(owner: string) {
  return 'push.' + privateIdentifier('watchlist-push', owner);
}

export function priceAlertPushWanted(owner: string): boolean | undefined {
  return preferences().getBoolean(pushKey(owner));
}

export function setPriceAlertPushWanted(owner: string, value: boolean) {
  preferences().set(pushKey(owner), value);
}

export function importedPriceAlertIds(scope: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(preferences().getString('imported.' + scope) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').slice(0, 80) : []);
  } catch {
    return new Set();
  }
}

export function saveImportedPriceAlertIds(scope: string, ids: readonly string[]) {
  preferences().set('imported.' + scope, JSON.stringify(ids.slice(0, 80)));
}
