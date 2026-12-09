import { useEffect, useMemo, useState } from 'react';

import { readAppConfig } from '@/config/appConfig';
import {
  hasFreshPortfolioDigest, readCachedPortfolioDigest, retainPortfolioDigest, type DigestRequest,
} from '@/features/portfolio/hooks/portfolioDigestRequests';
import type { PortfolioDigest } from '@/integrations/solana/portfolioDigestProtocol';
import { useAppActive } from '@/navigation/useAppActive';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

function useDigestRequest(): DigestRequest | null {
  const config = readAppConfig();
  const { address, generation, mainWalletAddress, signer, status } = useTradingSession();
  return useMemo(() => status === 'ready' && signer !== null && mainWalletAddress !== null && config.ok
    ? {
        address, config: config.value, mainWalletAddress, signer,
        scope: `${config.value.api.origin}:${mainWalletAddress}:${address ?? ''}:${generation}`,
      }
    : null, [address, config, generation, mainWalletAddress, signer, status]);
}

export function usePortfolioDigestPreload(enabled: boolean): void {
  const input = useDigestRequest();
  const active = useAppActive();
  useEffect(() => {
    if (!enabled || !active || input === null || hasFreshPortfolioDigest(input)) return;
    let release: (() => void) | undefined;
    const idle = requestIdleCallback(() => {
      if (hasFreshPortfolioDigest(input)) return;
      release = retainPortfolioDigest(input).release;
    }, { timeout: 500 });
    return () => {
      cancelIdleCallback(idle);
      release?.();
    };
  }, [active, enabled, input]);
}

export function usePortfolioDigest(active: boolean) {
  const input = useDigestRequest();
  const scope = input?.scope ?? null;
  const [attempt, setAttempt] = useState(0);
  const [request, setRequest] = useState<{
    readonly scope: string;
    readonly attempt: number;
    readonly report: PortfolioDigest | null;
  } | null>(null);
  const cached = readCachedPortfolioDigest(input);
  const completed = request?.scope === scope && request?.attempt === attempt;
  const fresh = completed ? request.report : null;
  const failed = completed && fresh?.performanceUsdUnits == null;
  const report = failed ? cached ?? fresh : fresh ?? cached;

  useEffect(() => {
    if (!active || input === null || (attempt === 0 && hasFreshPortfolioDigest(input))) return;
    let disposed = false;
    const read = retainPortfolioDigest(input);
    void read.promise.then(
      (report) => { if (!disposed) setRequest({ scope: input.scope, attempt, report }); },
      () => { if (!disposed) setRequest({ scope: input.scope, attempt, report: null }); },
    );
    return () => {
      disposed = true;
      read.release();
    };
  }, [active, attempt, input]);

  return {
    report,
    loading: active && scope !== null && !completed && (cached === null || attempt > 0),
    failed,
    retry: () => setAttempt((value) => value + 1),
  };
}
