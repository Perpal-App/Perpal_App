import { useFocusEffect } from 'expo-router';
import { startTransition, useCallback, useMemo, useRef, useState } from 'react';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  fetchSolanaWalletActivity,
  mergeWalletActivity,
  readSolanaWalletActivity,
  waitForWalletActivityIdle,
  type SolanaWalletActivity,
} from '@/integrations/solana/solanaWalletActivity';

type State = {
  readonly data: readonly SolanaWalletActivity[];
  readonly status: 'error' | 'loading' | 'ready' | 'stale';
};

type Scope = Parameters<typeof readSolanaWalletActivity>[0];
const LOADING: State = { data: [], status: 'loading' };
const REFRESH_AFTER_MS = 60_000;

export function useSolanaWalletActivity({
  phoenixProgramId,
  tradingAddress,
  mainAddress,
  rpcUrl,
  signer,
  usdcMint,
  usdtMint,
}: {
  readonly phoenixProgramId: string;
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
  const [refreshKey, setRefreshKey] = useState(0);
  const forceNetwork = useRef(false);
  // The scope owns the request. A replacement transport for the same wallet does not restart it.
  const signerRef = useRef(signer);
  signerRef.current = signer;
  const signerReady = signer !== null;
  const refresh = useCallback(() => {
    forceNetwork.current = true;
    setRefreshKey((value) => value + 1);
  }, []);

  useFocusEffect(useCallback(() => {
    if (scope === null || signerRef.current === null) return undefined;
    const forced = forceNetwork.current;
    forceNetwork.current = false;
    const cached = readSolanaWalletActivity(scope);
    if (!forced && cached !== null && !cached.incomplete && Date.now() - cached.updatedAtMs < REFRESH_AFTER_MS) {
      return undefined;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const update = (updater: (state: State) => State) => {
      if (signal.aborted) return;
      startTransition(() => setCurrent((last) => signal.aborted ? last : ({
        scope,
        state: updater(last?.scope === scope ? last.state : cachedState(scope)),
      })));
    };
    void waitForWalletActivityIdle(signal).then(async () => {
      const transport = signerRef.current;
      if (signal.aborted || transport === null) return;
      if ([scope.phoenixProgramId, scope.rpcUrl, scope.usdcMint, scope.usdtMint].some((value) => value.length === 0)) {
        throw new Error('Wallet history configuration is unavailable.');
      }
      const result = await fetchSolanaWalletActivity({
        ...scope,
        onRecent: (recent) => update((last) => ({ data: mergeWalletActivity(last.data, recent), status: 'loading' })),
        signal,
        signer: transport,
      });
      update(() => ({
        data: result.data,
        status: result.incomplete ? (result.data.length > 0 ? 'stale' : 'error') : 'ready',
      }));
    }).catch((cause: unknown) => {
      if (signal.aborted) return;
      update((last) => ({ data: last.data, status: last.data.length === 0 ? 'error' : 'stale' }));
      if (__DEV__) {
        console.warn('[Perpal Solana activity refresh failed]', {
          errorName: cause instanceof Error ? cause.name : typeof cause,
        });
      }
    });

    return () => controller.abort();
  }, [refreshKey, scope, signerReady]));

  return { refresh, state: scope === null ? LOADING : current?.scope === scope ? current.state : cachedState(scope) };
}

function cachedState(scope: Scope): State {
  const snapshot = readSolanaWalletActivity(scope);
  if (snapshot === null) return LOADING;
  return { data: snapshot.data, status: snapshot.incomplete ? 'stale' : 'ready' };
}
