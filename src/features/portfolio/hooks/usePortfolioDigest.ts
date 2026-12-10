import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { GatewayError } from '@/integrations/api/gatewayClient';
import {
  DIGEST_REUSE_MS, hasFreshPortfolioDigest, readCachedPortfolioDigest, retainPortfolioDigest, type DigestRequest,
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
    readConfirmedPortfolioActivity(mainWalletAddress, 'wallet'), readConfirmedPortfolioActivity(address, 'wallet'),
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
  const [settled, setSettled] = useState<DigestRequest | null>(null);
  const report = readCachedPortfolioDigest(input);

  useEffect(() => {
    if (!active || !appActive || input === null) return;
    const activityRevision = input.activityRevision ?? 0;
    const recent = activityRevision > 0 && Date.now() - activityRevision < 40_000;
    let disposed = false;
    let release: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let followUps = 0;
    let consecutiveIncomplete = 0;
    const refresh = async () => {
      const read = retainPortfolioDigest(input);
      release = read.release;
      const archiveDelay = recent && followUps < MAX_FOLLOW_UPS ? 10_000 * 2 ** followUps : DIGEST_REUSE_MS;
      let delay = archiveDelay;
      try {
        const result: PortfolioDigest = await read.promise;
        if (result.coverage === 'partial_spot' || result.coverage === 'unavailable') {
          delay = Math.min(archiveDelay, refreshBackoff(consecutiveIncomplete++));
        } else {
          consecutiveIncomplete = 0;
        }
      } catch (cause) {
        delay = retryDelay(cause, consecutiveIncomplete++);
      } finally {
        if (disposed) return;
        release?.();
        release = undefined;
        // Re-read the cache after every archived response, including subsequent partial responses.
        setSettled({ ...input });
        followUps += 1;
        timer = setTimeout(() => void refresh(), delay);
      }
    };
    const cached = readCachedPortfolioDigest(input);
    if (!recent && cached !== null && hasFreshPortfolioDigest(input)) {
      timer = setTimeout(() => void refresh(), Math.max(0, cached.updatedAtMs + DIGEST_REUSE_MS - Date.now()));
    } else void refresh();
    return () => {
      disposed = true;
      release?.();
      clearTimeout(timer);
    };
  }, [active, appActive, input]);

  return {
    report,
    loading: active && input !== null && report === null &&
      (settled?.scope !== input.scope || settled.signer !== input.signer || settled.activityRevision !== input.activityRevision),
  };
}

function refreshBackoff(attempt: number): number {
  return 3_000 * 2 ** Math.min(attempt, 4);
}

function retryDelay(cause: unknown, attempt: number): number {
  if (!(cause instanceof GatewayError) || (cause.status !== 0 && cause.status !== 429 && cause.status < 500)) {
    return DIGEST_REUSE_MS;
  }
  return Math.max(cause.retryAfterMs ?? 0, refreshBackoff(attempt));
}
