import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import {
  fetchPhoenixFundingHistory,
  type PhoenixFundingPoint,
} from '@/integrations/perps/phoenix/phoenixPublicMarket';

export type PhoenixFundingHistoryState = {
  readonly points: readonly PhoenixFundingPoint[];
  readonly status: 'loading' | 'ready' | 'error';
};

export function usePhoenixFundingHistory(
  apiOrigin: string,
  symbol: string,
  limit: number,
): PhoenixFundingHistoryState {
  const [state, setState] = useState<PhoenixFundingHistoryState>({
    points: [],
    status: 'loading',
  });

  useFocusEffect(
    useCallback(() => {
      if (apiOrigin.length === 0 || symbol.length === 0) {
        setState({ points: [], status: 'error' });
        return undefined;
      }
      const controller = new AbortController();
      setState({ points: [], status: 'loading' });
      void fetchPhoenixFundingHistory(apiOrigin, symbol, limit, controller.signal)
        .then((points) => {
          if (!controller.signal.aborted) setState({ points, status: 'ready' });
        })
        .catch((cause: unknown) => {
          if (controller.signal.aborted) return;
          setState({ points: [], status: 'error' });
          if (__DEV__) console.error('[Perpal Phoenix funding history failed]', {
            error: cause instanceof Error ? `${cause.name}:${cause.message}` : typeof cause,
            symbol,
          });
        });
      return () => controller.abort();
    }, [apiOrigin, limit, symbol]),
  );

  return state;
}
