import { useEffect, useState } from 'react';
import { createMMKV, type MMKV } from 'react-native-mmkv';

import { privateIdentifier } from '@/storage/privateIdentifier';

// Only the display preference persists. No balances, wallet addresses or network selection.
let store: MMKV | undefined;
function preferences() {
  store ??= createMMKV({
    id: 'perpal.portfolio.v1',
    compareBeforeSet: true,
    recoveryStrategy: 'discard-on-error',
  });
  return store;
}

const key = (owner: string) => privateIdentifier('portfolio-show-devnet', owner);
const listeners = new Set<(owner: string, visible: boolean) => void>();

export function setDevnetBalancesVisible(owner: string, visible: boolean): boolean {
  try {
    preferences().set(key(owner), visible);
  } catch {
    return false;
  }
  for (const listener of listeners) listener(owner, visible);
  return true;
}

export function useDevnetBalancesVisible(owner: string | null): boolean {
  const [setting, setSetting] = useState<{ owner: string; visible: boolean } | null>(null);
  useEffect(() => {
    if (!owner) {
      setSetting(null);
      return;
    }
    const update = (wallet: string, visible: boolean) => {
      if (wallet === owner) setSetting({ owner, visible });
    };
    try {
      update(owner, preferences().getBoolean(key(owner)) === true);
    } catch {
      update(owner, false);
    }
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, [owner]);
  return setting?.owner === owner && setting.visible;
}
