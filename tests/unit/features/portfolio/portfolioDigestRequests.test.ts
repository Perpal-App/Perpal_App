import type { AppConfig } from '@/config/appConfig';
import {
  hasFreshPortfolioDigest, preferPortfolioDigest, readCachedPortfolioDigest, retainPortfolioDigest, type DigestRequest,
} from '@/features/portfolio/hooks/portfolioDigestRequests';
import { postSignedGatewayRequest } from '@/integrations/api/gatewayClient';
import { DIGEST_WINDOW_MS, type PortfolioDigest } from '@/integrations/solana/portfolioDigestProtocol';

jest.mock('@/integrations/api/gatewayClient', () => ({ postSignedGatewayRequest: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({
  phoenixClient: () => ({ pda: { getTraderAddress: async () => 'trader' } }),
}));

it('hands the Portfolio prefetch to Analysis without sending a second request', async () => {
  const input: DigestRequest = {
    address: null,
    mainWalletAddress: 'wallet',
    scope: 'wallet-session',
    signer: { publicKey: new Uint8Array(32), sign: async () => new Uint8Array(64) },
    config: {
      cluster: 'mainnet',
      api: { origin: 'https://gateway.example' },
      perps: { phoenixApiOrigin: 'https://phoenix.example' },
    } as AppConfig,
  };
  const endAtMs = Date.now();
  const report: PortfolioDigest = {
    startAtMs: endAtMs - DIGEST_WINDOW_MS,
    endAtMs,
    updatedAtMs: endAtMs,
    coverage: 'complete',
    performanceUsdUnits: '-10000',
    moneyInUsdUnits: '0',
    moneyOutUsdUnits: '0',
    drivers: [],
  };
  jest.mocked(postSignedGatewayRequest).mockResolvedValueOnce(report);

  const preload = retainPortfolioDigest(input);
  preload.release();
  const screen = retainPortfolioDigest(input);
  try {
    expect(screen.promise).toBe(preload.promise);
    await expect(screen.promise).resolves.toEqual(report);
    expect(postSignedGatewayRequest).toHaveBeenCalledTimes(1);
    expect(readCachedPortfolioDigest(input)).toEqual(report);
    expect(readCachedPortfolioDigest({ ...input, scope: 'other-session' })).toBeNull();

    const afterSwap = { ...input, activityRevision: Date.now() };
    expect(hasFreshPortfolioDigest(afterSwap)).toBe(false);
    expect(readCachedPortfolioDigest(afterSwap)).toEqual(report);
    const observedAtMs = afterSwap.activityRevision + 30_000;
    const updated = { ...report, updatedAtMs: observedAtMs, activityEndAtMs: observedAtMs, completedSwaps: 1 };
    jest.mocked(postSignedGatewayRequest).mockResolvedValueOnce(updated);
    const refresh = retainPortfolioDigest(afterSwap);
    try {
      await expect(refresh.promise).resolves.toEqual(updated);
      expect(postSignedGatewayRequest).toHaveBeenLastCalledWith(expect.objectContaining({
        body: { wallets: [{ owner: 'wallet', trader: 'trader' }], activityRevision: afterSwap.activityRevision },
      }));
      expect(hasFreshPortfolioDigest(afterSwap)).toBe(true);
    } finally {
      refresh.release();
    }
  } finally {
    screen.release();
  }
});

it('retains the verified valuation while applying fresh activity from a partial same-window report', () => {
  const endAtMs = Date.now();
  const complete: PortfolioDigest = {
    startAtMs: endAtMs - DIGEST_WINDOW_MS, endAtMs, updatedAtMs: endAtMs,
    coverage: 'complete', performanceUsdUnits: '250000', moneyInUsdUnits: '1000000', moneyOutUsdUnits: '0',
    drivers: [], completedSwaps: 1,
  };
  const partial: PortfolioDigest = {
    ...complete, updatedAtMs: endAtMs + 1, coverage: 'partial_spot',
    performanceUsdUnits: '100000', moneyInUsdUnits: null, moneyOutUsdUnits: null, completedSwaps: 2,
  };
  expect(preferPortfolioDigest(complete, partial)).toEqual({ ...complete, completedSwaps: 2 });
  const nextWindow = { ...partial, startAtMs: partial.startAtMs + 1, endAtMs: endAtMs + 1 };
  expect(preferPortfolioDigest(complete, nextWindow)).toBe(nextWindow);
});
