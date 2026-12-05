import { base58 } from '@scure/base';

export const SWAP_EXIT_QUOTE_PATH = '/v1/swap/exit-quote';
export const SWAP_EXIT_QUOTE_OPERATION = 'swap.exit_quote';
export const SWAP_EXIT_QUOTE_TTL_MS = 15_000;
export const WALLET_SWAP_QUOTE_PATH = '/v1/swap/quote';
export const WALLET_SWAP_QUOTE_OPERATION = 'swap.quote';
export const SWAP_TOKEN_SEARCH_PATH = '/v1/swap/tokens';
export const SWAP_TOKEN_SEARCH_OPERATION = 'swap.tokens';

export type WalletSwapPairQuote = {
  readonly inputMint: string;
  readonly outputMint: string;
  readonly inputBaseUnits: string;
  readonly outputBaseUnits: string;
  readonly expiresAtMs: number;
};

export function isSwapMint(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u.test(value)) return false;
  return base58.decode(value).length === 32;
}

export type WalletSwapQuote = {
  readonly from: 'SOL' | 'USDC';
  readonly inputBaseUnits: string;
  readonly outputBaseUnits: string;
  readonly expiresAtMs: number;
};

export type SwapExitQuote = {
  readonly inputLamports: string;
  readonly outputUsdcBaseUnits: string;
  readonly expiresAtMs: number;
};

export function isPositiveU64String(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/u.test(value) && BigInt(value) <= (1n << 64n) - 1n;
}
