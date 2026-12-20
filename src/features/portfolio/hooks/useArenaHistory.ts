import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { fetchArenaPage, type ArenaPage, type ArenaReceipt } from '@/integrations/perps-arena/history';

type State = ArenaPage & { readonly owner: string | null; readonly loading: boolean };
const empty: State = { owner: null, receipts: [], before: null, incomplete: false, loading: false };

function mergePage(prior: readonly ArenaReceipt[], next: readonly ArenaReceipt[]) {
  const distinct = new Map(prior.map(item => [item.signature, item]));
  for (const item of next) distinct.set(item.signature, item);
  return [...distinct.values()];
}

/** Keep transaction IDs only for this screen and wallet. Refresh the head when a match settles
 * while History is visible. Stop the read immediately on blur, sign-out or an account switch. */
export function useArenaHistory(owner: string | null, lastEventMs: number | undefined) {
  const [state, setState] = useState<State>(empty);
  const request = useRef<AbortController | null>(null);
  const load = useCallback((before: string | null) => {
    if (!owner || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setState(prev => ({ ...(prev.owner === owner ? prev : empty), owner, loading: true, incomplete: false }));
    void fetchArenaPage(owner, before, signal).then(page => {
      if (signal.aborted) return;
      setState(prev => {
        if (prev.owner !== owner) return prev;
        const prior = before || page.incomplete ? prev.receipts : [];
        return { ...page, owner, loading: false, receipts: mergePage(prior, page.receipts) };
      });
    }).catch(() => {
      if (signal.aborted) return;
      setState(prev => prev.owner === owner ? { ...prev, before, loading: false, incomplete: true } : prev);
    }).finally(() => {
      if (request.current === controller) request.current = null;
    });
  }, [owner]);

  useFocusEffect(useCallback(() => {
    if (owner) load(null);
    else setState(empty);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [owner, lastEventMs, load]));

  const current = state.owner === owner ? state : empty;
  return {
    receipts: current.receipts,
    loading: current.loading || (!!owner && owner !== state.owner),
    incomplete: current.incomplete,
    more: current.before !== null,
    loadMore: () => load(current.before),
  };
}
