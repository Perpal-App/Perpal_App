export const SWAP_EXIT_QUOTE_PATH = '/v1/swap/exit-quote';
export const SWAP_EXIT_QUOTE_OPERATION = 'swap.exit_quote';
export const SWAP_EXIT_QUOTE_TTL_MS = 15_000;
export const WALLET_SWAP_QUOTE_PATH = '/v1/swap/quote';
export const WALLET_SWAP_QUOTE_OPERATION = 'swap.quote';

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
