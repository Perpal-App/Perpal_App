import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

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
