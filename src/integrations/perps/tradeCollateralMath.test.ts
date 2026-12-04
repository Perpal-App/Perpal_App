import { collateralShortfall } from '@/integrations/perps/tradeCollateralMath';

describe('collateralShortfall', () => {
  it('preserves small shortfalls in native USDC units', () => {
    expect(collateralShortfall(400_001n, 400_000n)).toBe(1n);
    expect(collateralShortfall(500_000n, 400_000n)).toBe(100_000n);
  });
});
