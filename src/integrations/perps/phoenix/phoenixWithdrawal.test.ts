import { availablePhoenixReturnBaseUnits } from './phoenixWithdrawal';

describe('availablePhoenixReturnBaseUnits', () => {
  it('deducts the quoted fee from the available collateral', () => {
    expect(availablePhoenixReturnBaseUnits(10_500_000n, 500_000n)).toBe(10_000_000n);
    expect(availablePhoenixReturnBaseUnits(10_500_000n, 750_000n)).toBe(9_750_000n);
    expect(availablePhoenixReturnBaseUnits(1_000_000n, 0n)).toBe(1_000_000n);
  });

  it('requires the gross minimum and a positive payout', () => {
    expect(availablePhoenixReturnBaseUnits(999_999n, 0n)).toBe(0n);
    expect(availablePhoenixReturnBaseUnits(1_000_000n, 1_000_000n)).toBe(0n);
  });
});
