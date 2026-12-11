/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { availablePhoenixReturnBaseUnits } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { concurrentWithdrawalQuote } from '@/integrations/perps/phoenix/phoenixWithdrawalPreparation';

jest.mock('@ellipsis-labs/rise', () => ({}));
jest.mock('@/integrations/observability/clientTelemetry', () => ({ recordClientTelemetry: jest.fn() }));

describe('availablePhoenixReturnBaseUnits', () => {
  it('deducts the quoted fee from the available collateral', () => {
    expect(availablePhoenixReturnBaseUnits(10_500_000n, 500_000n)).toBe(10_000_000n);
    expect(availablePhoenixReturnBaseUnits(10_500_000n, 750_000n)).toBe(9_750_000n);
    expect(availablePhoenixReturnBaseUnits(1_000_000n, 0n)).toBe(1_000_000n);
  });

  it('allows sub-USDC payouts when collateral covers the live fee', () => {
    expect(availablePhoenixReturnBaseUnits(500_001n, 500_000n)).toBe(1n);
    expect(availablePhoenixReturnBaseUnits(1n, 0n)).toBe(1n);
    expect(availablePhoenixReturnBaseUnits(1_000_000n, 1_000_000n)).toBe(0n);
  });
});

describe('the combined withdrawal reads', () => {
  const fee = { ok: true, value: { context: { slot: 101 }, value: 5_000 } } as const;
  const simulation = { ok: true, value: { context: { slot: 102 }, value: { err: null } } } as const;

  it('uses the fee and simulation when both are at least as recent as the account read', () => {
    expect(concurrentWithdrawalQuote(fee, simulation, 101)).toEqual([fee, simulation]);
  });

  it('requires an ordered quote if either reply predates the account snapshot', () => {
    expect(concurrentWithdrawalQuote(fee, simulation, 102)).toBeNull();
    expect(concurrentWithdrawalQuote(fee, { ...simulation, value: { ...simulation.value, context: { slot: 99 } } }, 101))
      .toBeNull();
  });

  it('requires an ordered quote if the provider omitted a slot or could not price the blockhash', () => {
    expect(concurrentWithdrawalQuote(fee, { ...simulation, value: { value: { err: null } } }, 101)).toBeNull();
    expect(concurrentWithdrawalQuote({ ...fee, value: { ...fee.value, value: null } }, simulation, 101)).toBeNull();
  });
});
