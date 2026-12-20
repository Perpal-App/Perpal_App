import { useCallback, useState, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';

import { fetchDevnetBalances } from '@/integrations/perps-arena/devnetBalances';
import { useAppActive } from '@/navigation/useAppActive';
import { readInAppNotifications, subscribeInAppNotifications } from '@/storage/inAppNotifications';

type Balances = Awaited<ReturnType<typeof fetchDevnetBalances>>;
type Snapshot = { owner: string; balances: Balances | null; status: 'ready' | 'error' | 'loading' };

function lastArenaUpdate() {
  return readInAppNotifications().find(item =>
    item.kind === 'arena' && (item.status === 'confirmed' || item.status === 'settled'))?.createdAtMs;
}

/** A display-only read. Never publish these amounts to the mainnet wallet cache. */
export function useDevnetBalances(owner: string) {
  const active = useAppActive();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [revision, setRevision] = useState(0);
  const latestMatch = useSyncExternalStore(subscribeInAppNotifications, lastArenaUpdate, lastArenaUpdate);

  useFocusEffect(useCallback(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    setSnapshot(previous => ({
      owner, status: 'loading', balances: previous?.owner === owner ? previous.balances : null,
    }));
    void fetchDevnetBalances(owner, signal).then(balances => {
      if (!signal.aborted) setSnapshot({ owner, balances, status: 'ready' });
    }).catch(() => {
      if (!signal.aborted) setSnapshot({ owner, balances: null, status: 'error' });
    });
    return () => controller.abort();
  }, [active, owner, revision, latestMatch]));

  const current = snapshot?.owner === owner ? snapshot : null;
  return {
    balances: current?.balances ?? null,
    status: current?.status ?? 'loading',
    refresh: () => setRevision(value => value + 1),
  };
}
