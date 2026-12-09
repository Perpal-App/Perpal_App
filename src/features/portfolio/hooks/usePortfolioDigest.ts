import type { Authority } from '@ellipsis-labs/rise';
import { useEffect, useState } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  parsePortfolioDigest, PORTFOLIO_DIGEST_OPERATION, PORTFOLIO_DIGEST_PATH, type PortfolioDigest,
} from '@/integrations/solana/portfolioDigestProtocol';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const REUSE_MS = 2 * 60_000;
const MAX_CACHE_AGE_MS = 24 * 60 * 60_000;
type CachedDigest = { readonly scope: string; readonly report: PortfolioDigest };
const reportsBySigner = new WeakMap<GatewayRequestSigner, CachedDigest>();

export function usePortfolioDigest(active: boolean) {
  const config = readAppConfig();
  const { address, generation, mainWalletAddress, signer, status } = useTradingSession();
  const scope = status === 'ready' && signer !== null && mainWalletAddress !== null && config.ok
    ? `${config.value.api.origin}:${mainWalletAddress}:${address ?? ''}:${generation}` : null;
  const [attempt, setAttempt] = useState(0);
  const [request, setRequest] = useState<{
    readonly scope: string;
    readonly attempt: number;
    readonly report: PortfolioDigest | null;
  } | null>(null);
  const cached = signer === null ? null : readCached(signer, scope);
  const completed = request?.scope === scope && request?.attempt === attempt;
  const fresh = completed ? request.report : null;
  const report = fresh?.coverage === 'unavailable' ? cached ?? fresh : fresh ?? cached;

  useEffect(() => {
    if (!active || !config.ok || scope === null || signer === null || mainWalletAddress === null) return;
    const cached = readCached(signer, scope);
    if (attempt === 0 && cached !== null && Date.now() - cached.updatedAtMs < REUSE_MS) return;

    const controller = new AbortController();
    const read = async () => {
      try {
        const client = phoenixClient(config.value.perps.phoenixApiOrigin);
        const owners = address === null || address === mainWalletAddress ? [mainWalletAddress] : [mainWalletAddress, address];
        const wallets = await Promise.all(owners.map(async (owner) => ({
          owner,
          trader: await client.pda.getTraderAddress({ authority: owner as Authority, traderPdaIndex: 0, subaccountIndex: 0 }),
        })));
        const payload = await postSignedGatewayRequest<unknown>({
          body: { wallets }, cluster: config.value.cluster, operation: PORTFOLIO_DIGEST_OPERATION, signer,
          url: new URL(PORTFOLIO_DIGEST_PATH, config.value.api.origin).toString(), timeoutMs: 20_000, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const fresh = parsePortfolioDigest(payload);
        if (fresh.coverage !== 'unavailable') reportsBySigner.set(signer, { scope, report: fresh });
        setRequest({ scope, attempt, report: fresh });
      } catch {
        if (!controller.signal.aborted) setRequest({ scope, attempt, report: null });
      }
    };
    void read();
    return () => controller.abort();
  }, [active, address, attempt, config, mainWalletAddress, scope, signer]);

  return {
    report,
    loading: active && scope !== null && !completed && (cached === null || attempt > 0),
    failed: completed && (request.report === null || request.report.coverage === 'unavailable'),
    retry: () => setAttempt((value) => value + 1),
  };
}

function readCached(signer: GatewayRequestSigner, scope: string | null): PortfolioDigest | null {
  const cached = reportsBySigner.get(signer);
  return cached?.scope === scope && Date.now() - cached.report.updatedAtMs < MAX_CACHE_AGE_MS ? cached.report : null;
}
