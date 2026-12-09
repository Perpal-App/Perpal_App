import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';

export function resolveNativeWithdrawalAmount(input: {
  readonly amount: bigint | 'max';
  readonly balanceLamports: bigint;
  readonly feeLamports: bigint;
  readonly rentMinimumLamports: bigint;
}): bigint {
  const { amount, balanceLamports, feeLamports, rentMinimumLamports } = input;
  const afterFee = balanceLamports - feeLamports;
  const send = amount === 'max' ? afterFee : amount;
  if (send <= 0n || send > afterFee) {
    throw new DirectWithdrawalError('Not enough SOL with the fee.', 'insufficient_sol');
  }
  // The fee payer is checked before the transfer runs. The final check also allows draining to zero.
  if (balanceLamports >= rentMinimumLamports && afterFee < rentMinimumLamports) {
    throw new DirectWithdrawalError('Add SOL to cover the fee.', 'insufficient_sol');
  }
  const remaining = afterFee - send;
  if (afterFee >= rentMinimumLamports && remaining > 0n && remaining < rentMinimumLamports) {
    throw new DirectWithdrawalError('Use Max or send less SOL.', 'insufficient_rent');
  }
  return send;
}
