import { parseAmount } from '@/domain/money/amount';
import {
  estimatePhoenixOrderFee,
  maximumCrossCollateral,
  minimumPhoenixOrderNotional,
} from '@/integrations/perps/phoenix/phoenixOrderValidation';

describe('Phoenix live order terms', () => {
  it('values one market lot in USDC instead of treating its base quantity as USDC', () => {
    const market = { minOrderSize: '0.01' };
    expect(minimumPhoenixOrderNotional(market, parseAmount('64.71001', 10))).toBe(647_101n);
  });

  it('accepts a zero taker fee and accounts for maker fills on limit orders', () => {
    const fees = { makerFee: '0.00005', takerFee: '0' };
    expect(estimatePhoenixOrderFee(100_000_000n, 'market', fees)).toBe(0n);
    expect(estimatePhoenixOrderFee(100_000_000n, 'limit', fees)).toBe(5_000n);
    expect(estimatePhoenixOrderFee(100_000_000n, 'limit', {
      makerFee: '0.00005', takerFee: '0.00035',
    })).toBe(35_000n);
  });

  it('reserves the exact cross-margin fee when sizing from combined wallet and venue funds', () => {
    const funds = 20_000_000n;
    const fees = { makerFee: '0', takerFee: '0.00035' };
    const max = maximumCrossCollateral(funds, 10, fees);
    const debit = (amount: bigint) => amount + estimatePhoenixOrderFee(amount * 10n, 'market', fees);
    expect(debit(max)).toBeLessThanOrEqual(funds);
    expect(debit(max + 1n)).toBeGreaterThan(funds);
  });
});
