import type { Authority } from '@ellipsis-labs/rise';

import type { AppConfig } from '@/config/appConfig';
import { postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  parsePortfolioDigest, PORTFOLIO_DIGEST_OPERATION, PORTFOLIO_DIGEST_PATH, type PortfolioDigest,
} from '@/integrations/solana/portfolioDigestProtocol';

export const DIGEST_REUSE_MS = 2 * 60_000;
const ACTIVITY_INDEX_WINDOW_MS = 30_000;
const MAX_CACHE_AGE_MS = 24 * 60 * 60_000;
const HANDOFF_MS = 1_500;
const COVERAGE_ORDER = { unavailable: 0, partial_spot: 1, spot_only: 2, complete: 3 } as const;

export type DigestRequest = {
  readonly activityRevision?: number;
  readonly address: string | null;
  readonly config: AppConfig;
  readonly mainWalletAddress: string;
  readonly scope: string;
  readonly signer: GatewayRequestSigner;
};

type PendingRead = {
  readonly activityRevision: number;
  readonly scope: string;
  readonly controller: AbortController;
  readonly promise: Promise<PortfolioDigest>;
  readers: number;
  cancellation: ReturnType<typeof setTimeout> | undefined;
};

const reports = new WeakMap<GatewayRequestSigner, {
  readonly activityRevision: number;
  readonly scope: string;
  readonly report: PortfolioDigest;
}>();
const pending = new WeakMap<GatewayRequestSigner, PendingRead>();

export function readCachedPortfolioDigest(request: DigestRequest | null): PortfolioDigest | null {
  if (request === null) return null;
  const cached = reports.get(request.signer);
  return cached?.scope === request.scope && Date.now() - cached.report.updatedAtMs < MAX_CACHE_AGE_MS ? cached.report : null;
}

export function hasFreshPortfolioDigest(request: DigestRequest): boolean {
  const cached = readCachedPortfolioDigest(request);
  return cached !== null && (cached.coverage === 'complete' || cached.coverage === 'spot_only') &&
    cached.performanceUsdUnits !== null && Date.now() - cached.updatedAtMs < DIGEST_REUSE_MS &&
    (reports.get(request.signer)?.activityRevision ?? 0) >= (request.activityRevision ?? 0) &&
    ((request.activityRevision ?? 0) === 0 || (cached.activityEndAtMs ?? cached.updatedAtMs) >=
      (request.activityRevision ?? 0) + ACTIVITY_INDEX_WINDOW_MS);
}

export function preferPortfolioDigest(cached: PortfolioDigest | null, next: PortfolioDigest | null): PortfolioDigest | null {
  if (cached === null || next === null) return next ?? cached;
  if (next.updatedAtMs < cached.updatedAtMs) return cached;
  const sameWindow = cached.startAtMs === next.startAtMs && cached.endAtMs === next.endAtMs;
  if (!sameWindow) {
    return next.performanceUsdUnits === null && next.completedPerps == null && next.completedSwaps == null
      ? cached : next;
  }
  const valuation = COVERAGE_ORDER[next.coverage] < COVERAGE_ORDER[cached.coverage] ||
    (next.performanceUsdUnits === null && cached.performanceUsdUnits !== null) ? cached : next;
  const completedPerps = next.completedPerps ?? cached.completedPerps;
  const completedSwaps = next.completedSwaps ?? cached.completedSwaps;
  return {
    ...valuation,
    ...(next.activityEndAtMs === undefined ? {} : { activityEndAtMs: next.activityEndAtMs }),
    ...(completedPerps == null ? {} : { completedPerps }),
    ...(completedSwaps == null ? {} : { completedSwaps }),
  };
}

export function retainPortfolioDigest(request: DigestRequest) {
  const { scope, signer } = request;
  const activityRevision = request.activityRevision ?? 0;
  let read = pending.get(signer);
  if (read?.scope !== scope || read.activityRevision !== activityRevision || read.controller.signal.aborted) {
    read?.controller.abort();
    const controller = new AbortController();
    const next: PendingRead = {
      activityRevision,
      scope,
      controller,
      promise: fetchPortfolioDigest(request, controller.signal),
      readers: 0,
      cancellation: undefined,
    };
    pending.set(signer, next);
    const settled = () => {
      clearTimeout(next.cancellation);
      if (pending.get(signer) === next) pending.delete(signer);
    };
    void next.promise.then(settled, settled);
    read = next;
  }
  const retained = read;
  clearTimeout(retained.cancellation);
  retained.readers += 1;
  let released = false;
  return {
    promise: retained.promise,
    release: () => {
      if (released) return;
      released = true;
      retained.readers -= 1;
      if (retained.readers !== 0 || pending.get(signer) !== retained) return;
      // Portfolio can blur before Analysis mounts. Let it take over the same request.
      retained.cancellation = setTimeout(() => retained.controller.abort(), HANDOFF_MS);
    },
  };
}

async function fetchPortfolioDigest(request: DigestRequest, signal: AbortSignal): Promise<PortfolioDigest> {
  const { address, config, mainWalletAddress, scope, signer } = request;
  const activityRevision = request.activityRevision ?? 0;
  const client = phoenixClient(config.perps.phoenixApiOrigin);
  const owners = address === null || address === mainWalletAddress ? [mainWalletAddress] : [mainWalletAddress, address];
  const wallets = await Promise.all(owners.map(async (owner) => ({
    owner,
    trader: await client.pda.getTraderAddress({ authority: owner as Authority, traderPdaIndex: 0, subaccountIndex: 0 }),
  })));
  if (signal.aborted) throw new Error('Portfolio digest request was cancelled.');
  const payload = await postSignedGatewayRequest<unknown>({
    body: { wallets, ...(Date.now() - activityRevision < 120_000 && activityRevision > 0 ? { activityRevision } : {}) },
    cluster: config.cluster, operation: PORTFOLIO_DIGEST_OPERATION, signer,
    url: new URL(PORTFOLIO_DIGEST_PATH, config.api.origin).toString(), timeoutMs: 20_000, signal,
  });
  if (signal.aborted) throw new Error('Portfolio digest request was cancelled.');
  const report = parsePortfolioDigest(payload);
  const previous = reports.get(signer);
  if (previous?.scope === scope && previous.activityRevision > activityRevision) return report;
  const preferred = preferPortfolioDigest(readCachedPortfolioDigest(request), report) ?? report;
  reports.set(signer, { activityRevision, scope, report: preferred });
  return report;
}
