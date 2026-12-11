import { useFocusEffect } from 'expo-router';
import { startTransition, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  fetchSolanaWalletActivity,
  mergeWalletActivity,
  readSolanaWalletActivity,
  waitForWalletActivityIdle,
  type SolanaWalletActivity,
} from '@/integrations/solana/solanaWalletActivity';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

type State = {
  readonly data: readonly SolanaWalletActivity[];
  readonly status: 'error' | 'loading' | 'ready' | 'stale';
};

type Scope = Parameters<typeof readSolanaWalletActivity>[0];
const LOADING: State = { data: [], status: 'loading' };
const REFRESH_AFTER_MS = 60_000;
const RETRY_BASE_MS = 2_000;

export function useSolanaWalletActivity({
  phoenixProgramId,
  keepFresh = false,
  tradingAddress,
  mainAddress,
  rpcUrl,
  signer,
  usdcMint,
  usdtMint,
}: {
  readonly phoenixProgramId: string;
  readonly keepFresh?: boolean;
  readonly tradingAddress: string;
  readonly mainAddress: string | null;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
}) {
  const scope = useMemo<Scope | null>(() => mainAddress === null ? null : ({
    mainAddress, phoenixProgramId, rpcUrl, tradingAddress, usdcMint, usdtMint,
  }), [mainAddress, phoenixProgramId, rpcUrl, tradingAddress, usdcMint, usdtMint]);
  const [current, setCurrent] = useState<{ readonly scope: Scope; readonly state: State } | null>(null);
  const activityRevision = useSyncExternalStore(subscribeConfirmedPortfolioActivity, () => Math.max(
    readConfirmedPortfolioActivity(mainAddress, 'swap'), readConfirmedPortfolioActivity(tradingAddress, 'swap'),
    readConfirmedPortfolioActivity(mainAddress, 'wallet'), readConfirmedPortfolioActivity(tradingAddress, 'wallet'),
  ));
  // The scope owns the request. A replacement transport for the same wallet does not restart it.
  const signerRef = useRef(signer);
  signerRef.current = signer;
  const signerReady = signer !== null;

  useFocusEffect(useCallback(() => {
    if (scope === null || !signerReady) return undefined;
    if ([scope.phoenixProgramId, scope.rpcUrl, scope.usdcMint, scope.usdtMint].some((value) => value.length === 0)) {
      setCurrent({ scope, state: { data: [], status: 'error' } });
      return undefined;
    }
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let active = isForeground();

    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        timer = undefined;
        void refresh();
      }, delay);
    };
    const refresh = async () => {
      const transport = signerRef.current;
      if (!active || controller !== null || transport === null) return;
      const request = new AbortController();
      controller = request;
      const { signal } = request;
      const update = (updater: (state: State) => State) => {
        if (!signal.aborted) startTransition(() => setCurrent((last) => signal.aborted ? last : ({
          scope,
          state: updater(last?.scope === scope ? last.state : cachedState(scope)),
        })));
      };
      try {
        await waitForWalletActivityIdle(signal);
        if (signal.aborted) return;
        const result = await fetchSolanaWalletActivity({
          ...scope,
          onRecent: (recent) => update((last) => ({ data: mergeWalletActivity(last.data, recent), status: 'loading' })),
          signal,
          signer: transport,
        });
        if (signal.aborted) return;
        failures = result.incomplete ? failures + 1 : 0;
        update(() => ({ data: result.data, status: statusOf(result.data, result.incomplete) }));
      } catch (cause: unknown) {
        if (signal.aborted) return;
        failures += 1;
        update((last) => ({ data: last.data, status: statusOf(last.data, true) }));
        if (__DEV__ && failures === 1) {
          console.info('[Perpal Solana activity]', {
            errorName: cause instanceof Error ? cause.name : typeof cause,
            event: 'refresh_recovery_scheduled',
          });
        }
      } finally {
        if (controller === request) controller = null;
        if (keepFresh && active && !signal.aborted) schedule(nextRefreshDelay(failures));
      }
    };
    const stop = () => {
      clearTimeout(timer);
      timer = undefined;
      controller?.abort();
      controller = null;
    };
    const resume = () => {
      if (!active || timer !== undefined || controller !== null) return;
      const cached = readSolanaWalletActivity(scope);
      const remaining = cached === null || cached.incomplete || cached.updatedAtMs < activityRevision
        ? 0 : cached.updatedAtMs + REFRESH_AFTER_MS - Date.now();
      if (remaining > 0) {
        if (keepFresh) schedule(remaining);
      } else void refresh();
    };
    const subscription = AppState.addEventListener('change', (state) => {
      active = state === 'active';
      if (active) resume();
      else stop();
    });
    resume();

    return () => {
      active = false;
      stop();
      subscription.remove();
    };
  }, [activityRevision, keepFresh, scope, signerReady]));

  return scope === null ? LOADING : current?.scope === scope ? current.state : cachedState(scope);
}

function cachedState(scope: Scope): State {
  const snapshot = readSolanaWalletActivity(scope);
  if (snapshot === null) return LOADING;
  return { data: snapshot.data, status: statusOf(snapshot.data, snapshot.incomplete) };
}

function statusOf(data: readonly SolanaWalletActivity[], incomplete: boolean): State['status'] {
  if (!incomplete) return 'ready';
  return data.length === 0 ? 'error' : 'stale';
}

function isForeground(): boolean {
  return AppState.currentState === 'active' || AppState.currentState === null;
}

function nextRefreshDelay(failures: number): number {
  if (failures === 0) return REFRESH_AFTER_MS;
  const backoff = RETRY_BASE_MS * 2 ** Math.min(failures - 1, 5);
  return Math.min(REFRESH_AFTER_MS, Math.round(backoff * (1 + Math.random() * 0.2)));
}
