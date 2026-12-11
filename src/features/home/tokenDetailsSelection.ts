import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

// A search selection paints the next screen immediately. The URL carries only the canonical mint.
let selectedToken: SwapToken | null = null;

export function rememberTokenDetailsSelection(token: SwapToken): void {
  selectedToken = token;
}

export function readTokenDetailsSelection(mint: string | null): SwapToken | null {
  return selectedToken?.mint === mint ? selectedToken : null;
}
