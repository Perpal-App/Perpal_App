import {
  DIGEST_HOUR_MS, DIGEST_WINDOW_MS, type PortfolioDigest,
} from '../../../src/integrations/solana/portfolioDigestProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import type { GatewayConfig, WorkerEnv } from './env';
import { errorResponse } from './gatewayResponses';
import { readPhoenixDigest, type DigestWallet } from './portfolioDigestPhoenix';
import { digestValue, loadDigestPrices, type DigestPrices } from './portfolioDigestPrices';
import { assembleDigest } from './portfolioDigestReport';
import { digestArchiveFailure } from './portfolioDigestDiagnostics';
import {
  fetchDigestJson, NATIVE_SOL_MINT, readDigestLedger, readDigestTraderFirstActivity,
} from './portfolioDigestSolana';
import type { RequestState } from './requestState';

const MAX_PRICED_ASSETS = 10;

export async function handlePortfolioDigest(input: {
  readonly config: GatewayConfig;
  readonly env: WorkerEnv;
  readonly payload: unknown;
  readonly signal: AbortSignal;
  readonly state: RequestState;
  readonly bodyHash: string;
  readonly traceId: string;
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<{ readonly response: Response; readonly outcome: string; readonly upstreamMs?: number }> {
  const reject = (status: number, code: string) => ({
    response: errorResponse(status, code, 'Portfolio digest is unavailable.', input.traceId),
    outcome: status === 400 ? 'rejected' : 'error',
  });
  const wallets = parseWallets(input.payload);
  if (wallets === null) return reject(400, 'digest_invalid_wallet');
  const provider = input.config.providers.find(({ id }) => id === 'helius');
  const phoenixProgram = input.env.PHOENIX_PROGRAM_ID;
  const emberProgram = input.env.PHOENIX_EMBER_PROGRAM_ID;
  const collateralMint = input.config.collateralMint;
  const phoenixOrigin = input.env.PHOENIX_API_ORIGIN;
  if (!isSwapMint(phoenixProgram) || !isSwapMint(emberProgram) || !isSwapMint(collateralMint) || !isHttpsOrigin(phoenixOrigin)) {
    return reject(503, 'digest_unconfigured');
  }
  const started = performance.now();
  const activityEndAtMs = Date.now();
  const endAtMs = Math.floor((activityEndAtMs - 120_000) / DIGEST_HOUR_MS) * DIGEST_HOUR_MS;
  const startAtMs = endAtMs - DIGEST_WINDOW_MS;
  const cacheKey = `digest:v8:${endAtMs}:${input.bodyHash}`;
  const lockKey = 'digest:in-flight';
  try {
    const cached = await input.state.get(cacheKey);
    if (cached !== null) return { response: privateResponse(cached), outcome: 'cached' };
    if (!await input.state.reserve(lockKey, input.traceId, 25)) {
      const busy = reject(429, 'digest_refreshing');
      busy.response.headers.set('retry-after', '2');
      return busy;
    }
  } catch {
    return reject(503, 'digest_state_unavailable');
  }

  try {
    const report = await loadReport({
      env: input.env, signal: input.signal, traceId: input.traceId,
      archiveScope: `${input.state.id.toString()}:${input.bodyHash}`,
      ...(input.waitUntil === undefined ? {} : { waitUntil: input.waitUntil }),
      wallets, provider, phoenixOrigin, phoenixProgram, emberProgram, collateralMint, startAtMs, endAtMs, activityEndAtMs,
    });
    const body = digestBody(report);
    if (report.coverage === 'complete') {
      // Recently confirmed activity may still be reaching the archive. Reuse briefly through that window.
      const ttl = typeof (input.payload as { activityRevision?: unknown }).activityRevision === 'number' ? 8 : 120;
      await input.state.put(cacheKey, body, ttl).catch(() => undefined);
    }
    return { response: privateResponse(body), outcome: report.coverage, upstreamMs: performance.now() - started };
  } catch {
    return reject(502, 'digest_unavailable');
  } finally {
    await input.state.release(lockKey, input.traceId).catch(() => undefined);
  }
}

async function loadReport(input: {
  readonly env: WorkerEnv;
  readonly signal: AbortSignal;
  readonly traceId: string;
  readonly wallets: readonly DigestWallet[];
  readonly provider: GatewayConfig['providers'][number] | undefined;
  readonly phoenixOrigin: string;
  readonly phoenixProgram: string;
  readonly emberProgram: string;
  readonly collateralMint: string;
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly activityEndAtMs: number;
  readonly archiveScope: string;
  readonly waitUntil?: (promise: Promise<unknown>) => void;
}) {
  const { wallets, provider, phoenixOrigin, phoenixProgram, emberProgram, collateralMint, startAtMs, endAtMs } = input;
  const window = { startAtMs, endAtMs, signal: AbortSignal.any([input.signal, AbortSignal.timeout(17_000)]) };
  const phoenixReads = new Map<string, Promise<unknown>>();
  const read = (path: string) => {
    const existing = phoenixReads.get(path);
    if (existing !== undefined) return existing;
    const pending = fetchDigestJson(new URL(path, phoenixOrigin), window.signal);
    phoenixReads.set(path, pending);
    void pending.catch(() => { if (phoenixReads.get(path) === pending) phoenixReads.delete(path); });
    return pending;
  };
  const phoenixFor = (from: number) => Promise.all(wallets.map((wallet) => readPhoenixDigest({
    startAtMs: from, historyStartAtMs: startAtMs, endAtMs, activityEndAtMs: input.activityEndAtMs,
    signal: window.signal, wallet, origin: phoenixOrigin, read,
    ...(provider === undefined ? {} : {
      readFirstActivity: () => readDigestTraderFirstActivity(provider, wallet.trader, window.signal, input.archiveScope),
    }),
  }).catch(() => ({ completed: null, equity: null }))));
  const phoenixRequest = phoenixFor(startAtMs);
  const noPrices: DigestPrices = new Map();
  const readPrices = (mints: readonly string[]) =>
    loadDigestPrices({ ...window, env: input.env, mints,
      ...(input.waitUntil === undefined ? {} : { waitUntil: input.waitUntil }),
    }).catch(() => noPrices);
  const commonMints = [NATIVE_SOL_MINT, collateralMint];
  // Start the standard prices before paging through the wallet so all three sources share the request budget.
  const [ledger, commonPrices] = await Promise.all([
    provider === undefined ? null : readDigestLedger({
      ...window, owners: wallets.map(({ owner }) => owner), provider, phoenixProgram, emberProgram, collateralMint,
      archiveScope: input.archiveScope,
    }).catch((cause: unknown) => {
      console.warn('[Portfolio digest archive]', { traceId: input.traceId, ...digestArchiveFailure(cause) });
      return null;
    }),
    provider === undefined ? noPrices : readPrices(commonMints),
  ]);
  const verifiedStart = ledger?.startAtMs ?? startAtMs;
  const additionalMints = ledger === null ? [] : [...new Set([
    ...ledger.end.keys(), ...ledger.start.keys(),
    ...ledger.entries.flatMap(({ effects, external }) => [...effects.keys(), ...external.keys()]),
  ])].filter((mint) => !commonMints.includes(mint)).slice(0, MAX_PRICED_ASSETS - commonMints.length);
  const [additionalPrices, phoenix] = await Promise.all([
    additionalMints.length === 0 ? noPrices : readPrices(additionalMints),
    verifiedStart === startAtMs ? phoenixRequest : phoenixFor(verifiedStart),
  ]);
  const prices: DigestPrices = new Map([...commonPrices, ...additionalPrices]);
  const baseReport = assembleDigest({
    startAtMs: verifiedStart, endAtMs, updatedAtMs: Date.now(), collateralMint, ledger,
    prices, phoenix,
  });
  const activityStartAtMs = Math.max(verifiedStart, input.activityEndAtMs - DIGEST_WINDOW_MS);
  const report: PortfolioDigest = {
    ...baseReport,
    activityEndAtMs: input.activityEndAtMs,
    completedSwaps: ledger?.swapTimes?.filter((time) => time >= activityStartAtMs && time < input.activityEndAtMs).length ?? null,
  };
  if (ledger !== null && report.coverage !== 'complete') {
    const missingMarks = (holdings: typeof ledger.start, atMs: number) =>
      [...holdings].filter(([mint, quantity]) => digestValue(prices, mint, quantity, atMs) === null).length;
    console.warn('[Portfolio digest coverage]', {
      traceId: input.traceId,
      coverage: report.coverage,
      solMarks: prices.get(NATIVE_SOL_MINT)?.length ?? 0,
      usdcMarks: prices.get(collateralMint)?.length ?? 0,
      unpricedOpeningAssets: missingMarks(ledger.start, verifiedStart),
      unpricedClosingAssets: missingMarks(ledger.end, endAtMs),
      unclassifiedEntries: ledger.entries.filter(({ kind }) => kind === 'unknown').length,
      missingPhoenixEquity: phoenix.filter(({ equity }) => equity === null).length,
    });
  }
  return report;
}

function digestBody(report: PortfolioDigest): string {
  // Earlier clients require this field. Null hides the retired fill count in those builds.
  return JSON.stringify({ ...report, phoenixFills: null });
}

function privateResponse(body: string): Response {
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });
}

function parseWallets(value: unknown): readonly DigestWallet[] | null {
  const body = value as { wallets?: unknown; activityRevision?: unknown } | null;
  if (body === null || typeof body !== 'object' ||
      Object.keys(body).some((key) => key !== 'wallets' && key !== 'activityRevision') ||
      (body.activityRevision !== undefined && (!Number.isSafeInteger(body.activityRevision) ||
        Math.abs(Date.now() - Number(body.activityRevision)) > 180_000)) ||
      !Array.isArray(body.wallets) || body.wallets.length < 1 || body.wallets.length > 2) return null;
  const wallets: DigestWallet[] = [];
  for (const item of body.wallets) {
    const row = item as Partial<DigestWallet> | null;
    if (row === null || typeof row !== 'object' || Object.keys(row).length !== 2 ||
        !isSwapMint(row.owner) || !isSwapMint(row.trader) ||
        wallets.some(({ owner, trader }) => owner === row.owner || trader === row.trader)) return null;
    wallets.push({ owner: row.owner, trader: row.trader });
  }
  return wallets;
}

function isHttpsOrigin(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
}

