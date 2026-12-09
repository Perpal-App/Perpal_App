import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { readAppConfig } from '@/config/appConfig';
import {
  hasFreshPortfolioDigest, readCachedPortfolioDigest, retainPortfolioDigest, type DigestRequest,
} from '@/features/portfolio/hooks/portfolioDigestRequests';
import type { PortfolioDigest } from '@/integrations/solana/portfolioDigestProtocol';
import { useAppActive } from '@/navigation/useAppActive';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

function useDigestRequest(): DigestRequest | null {
  const config = readAppConfig();
  const { address, generation, mainWalletAddress, signer, status } = useTradingSession();
  const activityRevision = useSyncExternalStore(subscribeConfirmedPortfolioActivity, () => Math.max(
    readConfirmedPortfolioActivity(mainWalletAddress, 'perps'), readConfirmedPortfolioActivity(mainWalletAddress, 'swap'),
    readConfirmedPortfolioActivity(address, 'perps'), readConfirmedPortfolioActivity(address, 'swap'),
  ));
  return useMemo(() => status === 'ready' && signer !== null && mainWalletAddress !== null && config.ok
    ? {
        activityRevision, address, config: config.value, mainWalletAddress, signer,
        scope: `${config.value.api.origin}:${mainWalletAddress}:${address ?? ''}:${generation}`,
      }
    : null, [activityRevision, address, config, generation, mainWalletAddress, signer, status]);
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
  const appActive = useAppActive();
  const scope = input?.scope ?? null;
  const [attempt, setAttempt] = useState(0);
  const [request, setRequest] = useState<{
    readonly scope: string;
    readonly attempt: number;
    readonly activityRevision: number;
    readonly report: PortfolioDigest | null;
  } | null>(null);
  const cached = readCachedPortfolioDigest(input);
  const completed = request?.scope === scope && request?.attempt === attempt &&
    request.activityRevision === input?.activityRevision;
  const fresh = request?.scope === scope ? request.report : null;
  const failed = completed && fresh?.performanceUsdUnits == null;
  const latest = fresh !== null && (cached === null || fresh.updatedAtMs >= cached.updatedAtMs) ? fresh : cached;
  const report = latest?.performanceUsdUnits == null && cached !== null ? {
    ...cached,
    ...(latest?.completedPerps == null ? {} : { completedPerps: latest.completedPerps }),
    ...(latest?.completedSwaps == null ? {} : { completedSwaps: latest.completedSwaps }),
  } : latest;

  useEffect(() => {
    if (!active || !appActive || input === null) return;
    const activityRevision = input.activityRevision ?? 0;
    const recent = Date.now() - activityRevision < 40_000;
    if (!recent && attempt === 0 && hasFreshPortfolioDigest(input)) return;
    let disposed = false;
    let release: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let followUps = 0;
    const refresh = async () => {
      const read = retainPortfolioDigest(input);
      release = read.release;
      try {
        const report = await read.promise;
        if (!disposed) setRequest({ scope: input.scope, attempt, activityRevision, report });
      } catch {
        if (!disposed && (!recent || followUps === 2)) {
          setRequest({ scope: input.scope, attempt, activityRevision, report: null });
        }
      } finally {
        if (disposed) return;
        release();
        release = undefined;
        if (recent && followUps < 2) {
          // The first completed read may precede finality or downstream indexing.
          timer = setTimeout(() => void refresh(), 10_000 * 2 ** followUps++);
        }
      }
    };
    void refresh();
    return () => {
      disposed = true;
      release?.();
      clearTimeout(timer);
    };
  }, [active, appActive, attempt, input]);

  return {
    report,
    loading: active && scope !== null && !completed && (cached === null || attempt > 0),
    failed,
    retry: () => setAttempt((value) => value + 1),
  };
}
