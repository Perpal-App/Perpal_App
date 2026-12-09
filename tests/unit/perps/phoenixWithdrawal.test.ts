/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { availablePhoenixReturnBaseUnits } from '@/integrations/perps/phoenix/phoenixWithdrawal';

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
