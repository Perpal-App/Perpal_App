import type { SwapToken } from './stablecoinSwapTypes';

export const SWAP_TRENDING_PATH = '/v1/swap/trending';
export const SWAP_TOKEN_CONTEXT_PATH = '/v1/swap/token-context';

export type TrendingSwapSource = 'jupiter' | 'solana';

export type TrendingSwapPage = {
  readonly source: TrendingSwapSource;
  readonly tokens: readonly SwapToken[];
  readonly nextPage: number | null;
};

export type SwapTokenMarketContext = SwapToken & {
  readonly priceUsd: string | null;
  readonly volume24hUsd: string | null;
  readonly asOfMs: number;
};
