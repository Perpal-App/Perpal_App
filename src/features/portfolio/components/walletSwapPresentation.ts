import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

export function formatSwapAmount(value: bigint, asset: SwapToken): string {
  return formatAmount(amountFromBaseUnits(value, asset.decimals));
}

/**
 * A token amount at a glance, cut down (never up, so a minimum never reads more than it is): from 1 up,
 * six significant digits with at least two places (`1,234.56`, `12.3456`); under 1, four significant
 * digits after the leading zeros (`0.002617`). Trailing zeros dropped.
 */
export function formatSwapAmountShort(value: bigint, asset: SwapToken): string {
  const text = formatSwapAmount(value, asset);
  const [whole = '0', fraction = ''] = text.split('.');
  const digits = whole.replace(/\D/gu, '');
  const lead = fraction.search(/[1-9]/u);
  const places = digits !== '0' ? Math.max(2, 6 - digits.length) : lead === -1 ? 0 : lead + 4;
  const kept = fraction.slice(0, places).replace(/0+$/u, '');
  return kept === '' ? whole : `${whole}.${kept}`;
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
