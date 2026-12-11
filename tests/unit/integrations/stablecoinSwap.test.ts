import {
  assertStablecoinSwapSolFunding,
  hasValidSwapRouteWeights,
  StablecoinSwapError,
} from '@/integrations/solana/stablecoinSwap';
import { signedSolanaRpcBatch, SolanaRpcError } from '@/integrations/api/signedSolanaRpc';
import { readSwapPreview } from '@/integrations/solana/stablecoinSwapPreview';
import type { VersionedTransaction } from '@solana/web3.js';

jest.mock('@/integrations/observability/tradeTiming', () => ({ logTradeTiming: jest.fn() }));
jest.mock('@/integrations/api/signedSolanaRpc', () => ({
  ...jest.requireActual('@/integrations/api/signedSolanaRpc'),
  signedSolanaRpcBatch: jest.fn(),
}));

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

it('shares one preview request and one rent read for equal-sized token accounts', async () => {
  const simulation = { ok: true, value: { value: { err: null, unitsConsumed: 25 } } } as const;
  const batch = jest.mocked(signedSolanaRpcBatch);
  batch.mockResolvedValueOnce([
    { ok: true, value: { value: 5_000 } },
    simulation,
    { ok: true, value: 890_880 },
    { ok: true, value: 2_039_280 },
  ]);
  const transaction = { message: { serialize: () => new Uint8Array([1]) } } as VersionedTransaction;
  const rpc = { rpcUrl: 'https://rpc.example', signer: { publicKey: new Uint8Array(32), sign: jest.fn() } };
  await expect(readSwapPreview(rpc, transaction, new Uint8Array([2]), 165, 165)).resolves.toEqual({
    fee: 5_000, feePayerRent: 890_880n, inputRent: 2_039_280n, outputRent: 2_039_280n, simulation,
  });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0]?.[0].requests.map(({ method }) => method)).toEqual([
    'getFeeForMessage', 'simulateTransaction', 'getMinimumBalanceForRentExemption', 'getMinimumBalanceForRentExemption',
  ]);
});

it('preserves simulation failures separately so funding can be validated first', async () => {
  const simulation = { ok: false, error: new SolanaRpcError('Simulate unavailable', 'rpc_-32005') } as const;
  jest.mocked(signedSolanaRpcBatch).mockResolvedValueOnce([
    { ok: true, value: { value: 5_000 } }, simulation, { ok: true, value: 890_880 },
  ]);
  const transaction = { message: { serialize: () => new Uint8Array([1]) } } as VersionedTransaction;
  const rpc = { rpcUrl: 'https://rpc.example', signer: { publicKey: new Uint8Array(32), sign: jest.fn() } };
  await expect(readSwapPreview(rpc, transaction, new Uint8Array([2]), null, null)).resolves.toMatchObject({
    fee: 5_000, inputRent: 0n, outputRent: 0n, simulation,
  });
});
