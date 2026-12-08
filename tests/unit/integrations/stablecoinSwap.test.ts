import {
  assertStablecoinSwapSolFunding,
  hasValidSwapRouteWeights,
  StablecoinSwapError,
} from '@/integrations/solana/stablecoinSwap';

describe('stablecoin swap validation', () => {
  it('allows exact funding and counts first-time token-account rent', () => {
    expect(() => assertStablecoinSwapSolFunding(5_000, 2_044_280, 2_039_280))
      .not.toThrow();
    expect(() => assertStablecoinSwapSolFunding(5_000, 2_044_279, 2_039_280))
      .toThrow(expect.objectContaining<Partial<StablecoinSwapError>>({
        code: 'insufficient_sol',
      }));
  });

  it('accepts sequential split routes without summing unrelated hop weights', () => {
    expect(hasValidSwapRouteWeights([
      { bps: 2_361 },
      { bps: 7_639 },
      { bps: 10_000 },
    ])).toBe(true);
    expect(hasValidSwapRouteWeights([{ bps: 10_001 }])).toBe(false);
  });

  it('rejects a swap that can pay account rent but leaves the fee payer below its rent minimum', () => {
    const feePayer = { minimumRentLamports: 890_880n, creditedLamports: 0n };
    expect(() => assertStablecoinSwapSolFunding(5_000, 2_935_159, 2_039_280, 0n, feePayer))
      .toThrow(expect.objectContaining<Partial<StablecoinSwapError>>({ code: 'insufficient_sol' }));
    expect(() => assertStablecoinSwapSolFunding(5_000, 2_935_160, 2_039_280, 0n, feePayer))
      .not.toThrow();
  });

  it('checks the fee deduction first and includes verified wrapped SOL rent refunds at settlement', () => {
    const feePayer = { minimumRentLamports: 890_880n, creditedLamports: 2_039_280n };
    expect(() => assertStablecoinSwapSolFunding(5_000, 890_880, 0, 0n, feePayer))
      .toThrow(expect.objectContaining<Partial<StablecoinSwapError>>({ code: 'insufficient_sol' }));
    expect(() => assertStablecoinSwapSolFunding(5_000, 3_000_000, 2_039_280, 955_000n, feePayer))
      .not.toThrow();
  });
});
