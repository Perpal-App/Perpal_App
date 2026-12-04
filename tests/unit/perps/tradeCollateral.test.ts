import {
  preparePhoenixTradeCollateral,
  submitTradeCollateralStep,
  TradeFundingRequirementError,
  type TradeCollateralStep,
} from '@/integrations/perps/tradeCollateral';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';

/**
 * The just-in-time collateral path, which had no coverage at all.
 *
 * It is the half of Phoenix funding that decides *how much* to deposit, and it is the only half that
 * asks the venue what it already holds. Every case here is about that arithmetic being right in base
 * units, plus the two rejections that must happen before a transaction is ever built.
 *
 * The deposit builder is mocked with Perpal’s 1 USDC launch minimum.
 */
jest.mock('@/integrations/perps/phoenix/phoenixDeposit', () => ({
  PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS: 1_000_000n,
  preparePhoenixDeposit: jest.fn(),
  submitPhoenixDeposit: jest.fn(),
}));
jest.mock('@/integrations/perps/phoenix/phoenixPortfolio', () => ({
  fetchFreshPhoenixPortfolio: jest.fn(),
}));
jest.mock('@/integrations/solana/stablecoinSwap', () => ({ readTokenBalance: jest.fn() }));
jest.mock('@/integrations/perps/tradeActionStorage', () => ({
  readPendingTradeAction: jest.fn().mockResolvedValue(null),
  removePendingTradeAction: jest.fn(),
  writePendingTradeAction: jest.fn(),
}));

const { preparePhoenixDeposit, submitPhoenixDeposit } = jest.requireMock(
  '@/integrations/perps/phoenix/phoenixDeposit',
) as {
  preparePhoenixDeposit: jest.Mock;
  submitPhoenixDeposit: jest.Mock;
};
const { fetchFreshPhoenixPortfolio } = jest.requireMock(
  '@/integrations/perps/phoenix/phoenixPortfolio',
) as { fetchFreshPhoenixPortfolio: jest.Mock };
const { readTokenBalance } = jest.requireMock(
  '@/integrations/solana/stablecoinSwap',
) as { readTokenBalance: jest.Mock };

/** Only collateral figures and readiness are used when preparing a top-up. */
function portfolio(availableToSpend: string): PhoenixPortfolioSnapshot {
  return { availableToSpend, initialized: true, balance: availableToSpend } as unknown as PhoenixPortfolioSnapshot;
}

function request(requiredBaseUnits: bigint) {
  return {
    apiOrigin: 'https://api.test',
    feePayer: 'CentralState11111111111111111111111111111111',
    owner: 'Owner1111111111111111111111111111111111111',
    requiredBaseUnits,
    rpcUrl: 'https://rpc.test',
    signal: new AbortController().signal,
    signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
    usdcMint: 'Usdc11111111111111111111111111111111111111',
  };
}

function depositAmountPassedToChain(): bigint {
  return (preparePhoenixDeposit.mock.calls[0]?.[0] as { amountBaseUnits: bigint }).amountBaseUnits;
}

beforeEach(() => {
  preparePhoenixDeposit.mockResolvedValue({ amountBaseUnits: 0n, expiresAtMs: 0, simulation: 'passed' });
  readTokenBalance.mockResolvedValue(1_000_000_000n);
});

describe('preparePhoenixTradeCollateral', () => {
  it('asks for no deposit when the account already holds the collateral', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('25.5'));

    await expect(preparePhoenixTradeCollateral(request(20_000_000n))).resolves.toBeNull();
    expect(preparePhoenixDeposit).not.toHaveBeenCalled();
  });

  it('treats an exactly-covered requirement as no shortfall', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('20'));

    await expect(preparePhoenixTradeCollateral(request(20_000_000n))).resolves.toBeNull();
  });

  it('deposits only the shortfall once it clears the venue minimum', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('5'));

    await preparePhoenixTradeCollateral(request(30_000_000n));

    expect(depositAmountPassedToChain()).toBe(25_000_000n);
  });

  it('rounds a shortfall under the venue minimum up to it', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('0'));

    await preparePhoenixTradeCollateral(request(300_000n));

    expect(depositAmountPassedToChain()).toBe(1_000_000n);
  });

  it('subtracts the credited balance before applying the minimum', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('5'));

    await preparePhoenixTradeCollateral(request(5_700_000n));

    expect(depositAmountPassedToChain()).toBe(1_000_000n);
  });

  it('rejects before building a transaction when the trading wallet cannot pay', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('0'));
    readTokenBalance.mockResolvedValue(0n);

    const failure = await preparePhoenixTradeCollateral(request(4_000_000n)).catch(
      (cause: unknown) => cause,
    );

    expect(failure).toBeInstanceOf(TradeFundingRequirementError);
    expect((failure as TradeFundingRequirementError).requirement).toEqual({
      minimumBaseUnits: 4_000_000n,
      usdcAvailableBaseUnits: 0n,
    });
    // The state behind the order ticket's funding dead end: nothing is signed, nothing is built.
    expect(preparePhoenixDeposit).not.toHaveBeenCalled();
  });

  it('rejects a malformed balance rather than coercing it', async () => {
    fetchFreshPhoenixPortfolio.mockResolvedValue(portfolio('not-a-number'));

    await expect(preparePhoenixTradeCollateral(request(4_000_000n))).rejects.toThrow(
      'Phoenix balance is invalid.',
    );
  });
});

describe('submitTradeCollateralStep', () => {
  function step(expiresAtMs: number): TradeCollateralStep {
    return {
      kind: 'phoenix-deposit',
      provider: 'phoenix',
      plan: {
        amountBaseUnits: 10_000_000n,
        expiresAtMs,
        idempotencyKey: 'key',
        simulation: 'passed',
      },
    } as unknown as TradeCollateralStep;
  }

  it('refuses an expired preparation without submitting it', async () => {
    await expect(submitTradeCollateralStep({
      owner: 'Owner1111111111111111111111111111111111111',
      rpcUrl: 'https://rpc.test',
      signal: new AbortController().signal,
      signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
      publicSigner: jest.fn(),
      step: step(Date.now() - 1),
    })).rejects.toThrow('Trade preparation expired. Prepare it again.');

    expect(submitPhoenixDeposit).not.toHaveBeenCalled();
  });

  it('submits a preparation that is still current', async () => {
    submitPhoenixDeposit.mockResolvedValue({ signature: 'sig', status: 'confirmed' });

    await expect(submitTradeCollateralStep({
      owner: 'Owner1111111111111111111111111111111111111',
      rpcUrl: 'https://rpc.test',
      signal: new AbortController().signal,
      signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
      publicSigner: jest.fn(),
      step: step(Date.now() + 30_000),
    })).resolves.toEqual({ signature: 'sig', status: 'confirmed' });

    expect(submitPhoenixDeposit).toHaveBeenCalledTimes(1);
  });
});
