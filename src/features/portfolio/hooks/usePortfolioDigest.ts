import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { GatewayError } from '@/integrations/api/gatewayClient';
import {
  hasFreshPortfolioDigest, preferPortfolioDigest, readCachedPortfolioDigest, retainPortfolioDigest, type DigestRequest,
} from '@/features/portfolio/hooks/portfolioDigestRequests';
import type { PortfolioDigest } from '@/integrations/solana/portfolioDigestProtocol';
import { useAppActive } from '@/navigation/useAppActive';
import { readConfirmedPortfolioActivity, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const MAX_FOLLOW_UPS = 2;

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
  const report = preferPortfolioDigest(cached, fresh);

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
      let delay = recent && followUps < MAX_FOLLOW_UPS ? 10_000 * 2 ** followUps : null;
      try {
        const report = await read.promise;
        if (!disposed) setRequest({ scope: input.scope, attempt, activityRevision, report });
        if ((report.coverage === 'partial_spot' || report.coverage === 'unavailable') && followUps === 0) {
          delay = 3_000;
        }
      } catch (cause) {
        delay = retryDelay(cause, followUps);
        if (!disposed && delay === null) {
          setRequest({ scope: input.scope, attempt, activityRevision, report: null });
        }
      } finally {
        if (disposed) return;
        release();
        release = undefined;
        if (delay !== null) {
          followUps += 1;
          timer = setTimeout(() => void refresh(), delay);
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

function retryDelay(cause: unknown, followUps: number): number | null {
  if (!(cause instanceof GatewayError) || cause.code === 'request_cancelled' ||
      (cause.status !== 0 && cause.status !== 429 && cause.status < 500) ||
      (cause.retryAfterMs !== null && cause.retryAfterMs > 10_000)) return null;
  const busy = cause.code === 'digest_refreshing';
  if (followUps >= MAX_FOLLOW_UPS + (busy ? 1 : 0)) return null;
  return Math.max(cause.retryAfterMs ?? 0, (busy ? 3_000 : 2_000) * 2 ** followUps);
}
