import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import { NATIVE_MINT } from '@solana/spl-token';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { WalletStablecoinSwapPlan } from '@/integrations/solana/walletStablecoinSwap';

export function formatSwapAmount(value: bigint, asset: SwapToken): string {
  return formatAmount(amountFromBaseUnits(value, asset.decimals));
}

export function formatSol(value: bigint): string {
  return `${formatAmount(amountFromBaseUnits(value, 9))} SOL`;
}

export function optionalSol(value: bigint): string | null {
  return value > 0n ? formatSol(value) : null;
}

export function parseSwapInput(value: string, asset: SwapToken): bigint | null {
  try {
    return parseAmount(value, asset.decimals).baseUnits;
  } catch {
    return null;
  }
}

export function maxConfirmationNotice(plan: WalletStablecoinSwapPlan): string | null {
  if (plan.amountMode !== 'max') return null;
  return plan.from.mint === NATIVE_MINT.toBase58()
    ? 'Maximum spendable SOL was calculated from the current network fee and account rent.'
    : `This spends your full ${plan.from.symbol} balance.`;
}

export function formatSwapExpiry(expiresAtMs: number): string {
  return new Date(expiresAtMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
