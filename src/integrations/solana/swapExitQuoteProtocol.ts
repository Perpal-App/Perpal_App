export const SWAP_EXIT_QUOTE_PATH = '/v1/swap/exit-quote';
export const SWAP_EXIT_QUOTE_OPERATION = 'swap.exit_quote';
export const SWAP_EXIT_QUOTE_TTL_MS = 15_000;

export type SwapExitQuote = {
  readonly inputLamports: string;
  readonly outputUsdcBaseUnits: string;
  readonly expiresAtMs: number;
};

export function isPositiveU64String(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/u.test(value) && BigInt(value) <= (1n << 64n) - 1n;
}
