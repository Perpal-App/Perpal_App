import type { SwapToken } from './stablecoinSwapTypes';
export const SWAP_TRENDING_PATH = '/v1/swap/trending';
export const SWAP_TOKEN_CONTEXT_PATH = '/v1/swap/token-context';
/**
 * The picker's lists, all from Jupiter's Tokens API over 24h: `trending` (toptrending), `memes`
 * (launchpad tokens among the trending and most traded), and `traded` (toptraded). Every token passes
 * the gateway's safety screen (`screenJupiterToken`): Jupiter-verified, not flagged suspicious, freeze
 * authority disabled, the classic SPL token program, organic score above low, and at least $100k of
 * liquidity. Memecoins must also have mint authority disabled.
 */
export type TrendingSwapSource = 'trending' | 'memes' | 'traded';
export const TRENDING_SWAP_SOURCES: readonly TrendingSwapSource[] = ['trending', 'memes', 'traded'];
/** A listed token with the market figures its row shows. Display only. */
export type TrendingSwapToken = SwapToken & {
  readonly priceUsd: number | null;
  /** The 24h price change in percent (`12.5` is +12.5%). */
  readonly change24hPct: number | null;
  readonly mcapUsd: number | null;
};
export type TrendingSwapPage = {
  readonly source: TrendingSwapSource;
  readonly tokens: readonly TrendingSwapToken[];
  readonly nextPage: number | null;
};
export type SwapTokenMarketContext = SwapToken & {
  readonly priceUsd: string | null;
  readonly volume24hUsd: string | null;
  readonly asOfMs: number;
};
