import type { SwapToken } from './stablecoinSwapTypes';
export const SWAP_TRENDING_PATH = '/v1/swap/trending';
export const SWAP_TOKEN_CONTEXT_PATH = '/v1/swap/token-context';
/**
 * The picker's 24h lists: Jupiter Trending and Top traded, and CoinGecko's trending Solana memecoin
 * pools. Every token passes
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
  readonly volume24hUsd: number | null;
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
  readonly liquidityUsd?: string | null;
};

export type SwapTokenMarketCheck = {
  readonly mint: string;
  readonly asOfMs: number;
  readonly token?: SwapToken | null;
  readonly mintAuthority?: boolean | null;
  readonly freezeAuthority?: boolean | null;
  readonly topPool: {
    readonly name?: string | null;
    readonly createdAtMs: number | null;
    readonly liquidityUsd: string | null;
    readonly buys1h: number | null;
    readonly sells1h: number | null;
  } | null;
  /** Share of supply in the provider's top ten holders, including custody and pool addresses. */
  readonly top10Pct: number | null;
  readonly holdersAsOfMs?: number | null;
  /** Top-pool sample, up to 300 recent trades from the last hour, in millionths of a dollar. */
  readonly recentTradeVolume?: {
    readonly buyUsdMicros: string;
    readonly sellUsdMicros: string;
  } | null;
};
