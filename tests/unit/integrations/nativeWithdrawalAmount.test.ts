import { resolveNativeWithdrawalAmount } from '@/integrations/solana/nativeWithdrawalAmount';

const quote = {
  balanceLamports: 1_000_000n,
  feeLamports: 5_000n,
  rentMinimumLamports: 650_240n,
};

describe('native SOL withdrawal amount', () => {
  it('drains Max after the quoted fee, including the native account reserve', () => {
    expect(resolveNativeWithdrawalAmount({ ...quote, amount: 'max' })).toBe(995_000n);
    expect(resolveNativeWithdrawalAmount({ ...quote, feeLamports: 7_500n, amount: 'max' })).toBe(992_500n);
  });

  it('rejects the old fixed-reserve amount and permits an exact rent-exempt remainder', () => {
    expect(() => resolveNativeWithdrawalAmount({ ...quote, amount: 990_000n })).toThrow('Use Max or send less SOL.');
    expect(resolveNativeWithdrawalAmount({ ...quote, amount: 344_760n })).toBe(344_760n);
  });

  it('checks fee-payer rent before the transfer and preserves a valid existing rent-paying account', () => {
    expect(() => resolveNativeWithdrawalAmount({ ...quote, balanceLamports: 651_000n, amount: 'max' }))
      .toThrow('Add SOL to cover the fee.');
    expect(() => resolveNativeWithdrawalAmount({ ...quote, balanceLamports: 4_000n, amount: 'max' }))
      .toThrow('Not enough SOL with the fee.');
    expect(resolveNativeWithdrawalAmount({ ...quote, balanceLamports: 200_000n, amount: 50_000n })).toBe(50_000n);
  });
});
