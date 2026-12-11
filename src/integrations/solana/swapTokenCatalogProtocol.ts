import type { SwapToken } from './stablecoinSwapTypes';
export const SWAP_TRENDING_PATH = '/v1/swap/trending';
export const SWAP_TOKEN_CONTEXT_PATH = '/v1/swap/token-context';
export const SWAP_TOKEN_NEWS_PATH = '/v1/swap/token-news';
export const TOKEN_NEWS_LIMIT = 4;
export const TOKEN_NEWS_AGE_MS = 30 * 86_400_000;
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
  readonly jupiterVerified?: boolean | null;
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
  readonly coinGeckoId?: string | null;
  readonly marketCapUsd?: string | null;
  readonly fullyDilutedValueUsd?: string | null;
  readonly totalSupply?: string | null;
  /** Snapshot only: the 24h price move in percent (`-4.2` is −4.2%), from the deepest pool it is base in. */
  readonly change24hPct?: number | null;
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
  /** Complete top-pool one-hour trade volume, in millionths of a dollar. */
  readonly recentTradeVolume?: {
    readonly buyUsdMicros: string;
    readonly sellUsdMicros: string;
    readonly fullHour?: true;
  } | null;
  /** Details view only: the deepest pools across the DEXes that list it, deepest first, at most five. */
  readonly pools?: readonly SwapTokenPool[] | null;
  /** Details view only: what the token says about itself, and GeckoTerminal's trust signals. */
  readonly profile?: SwapTokenProfile | null;
};
export type SwapTokenPool = {
  readonly address?: string | null;
  /** The DEX's display name (`Raydium CLMM`, `Orca`, `Meteora DLMM`). */
  readonly dex: string;
  readonly dexImageUrl?: string | null;
  /** The pair (`MEME / SOL`). */
  readonly name: string | null;
  readonly liquidityUsd: string | null;
  readonly volume24hUsd: string | null;
};
export type SwapTokenProfile = {
  /** Up to 280 characters of the token's own description, plain text. */
  readonly description: string | null;
  /** HTTPS only. */
  readonly website: string | null;
  /** Handles without the `@`. */
  readonly twitter: string | null;
  readonly telegram: string | null;
  readonly coinGeckoId?: string | null;
  readonly discord?: string | null;
  readonly farcaster?: string | null;
  readonly zora?: string | null;
  readonly reddit?: string | null;
  /** Verified on GeckoTerminal. */
  readonly verified: boolean | null;
  /** GeckoTerminal's trust score, 0–100. */
  readonly trustScore: number | null;
  readonly holderCount: number | null;
  /** The creator's share of supply, 0–100. */
  readonly developerPct: number | null;
  /** At most three. */
  readonly categories: readonly string[];
};

export function isCoinGeckoCoinId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/u.test(value);
}

export function parseDexImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.toString() : null;
  } catch {
    return null;
  }
}

const SOCIAL_HOSTS = {
  discord: ['discord.com', 'discord.gg', 'www.discord.com'],
  farcaster: ['farcaster.xyz', 'www.farcaster.xyz', 'warpcast.com', 'www.warpcast.com'],
  zora: ['zora.co', 'www.zora.co'],
  reddit: ['reddit.com', 'www.reddit.com'],
};

export function tokenProfileLink(value: unknown, platform?: keyof typeof SOCIAL_HOSTS): string | null {
  if (typeof value !== 'string' || value.length > 240) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    if (!url.hostname.includes('.') || (platform !== undefined && !SOCIAL_HOSTS[platform].includes(url.hostname))) return null;
    return url.toString();
  } catch {
    return null;
  }
}
