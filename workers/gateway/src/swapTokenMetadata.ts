import { isSwapTokenDecimals, type SwapToken } from '../../../src/integrations/solana/stablecoinSwapTypes';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import type { TrendingSwapToken } from '../../../src/integrations/solana/swapTokenCatalogProtocol';

export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseSwapToken(mint: unknown, symbol: unknown, name: unknown, icon: unknown, decimals: unknown): SwapToken | null {
  if (!isSwapMint(mint) || typeof symbol !== 'string' || symbol.trim() === '' ||
      !isSwapTokenDecimals(decimals)) return null;
  return {
    mint, symbol: symbol.trim().slice(0, 16), decimals,
    ...(typeof name === 'string' && name.trim() !== '' ? { name: name.trim().slice(0, 64) } : {}),
    imageUrl: typeof icon === 'string' && icon.startsWith('https://') && icon.length < 512 ? icon : null,
  };
}

export function parseJupiterSwapToken(token: Record<string, unknown>): TrendingSwapToken | null {
  const parsed = parseSwapToken(token.id, token.symbol, token.name, token.icon, token.decimals);
  if (parsed === null) return null;
  const stats = object(token.stats24h);
  const buy = nonnegative(stats?.buyVolume);
  const sell = nonnegative(stats?.sellVolume);
  const price = nonnegative(token.usdPrice);
  const marketCap = nonnegative(token.mcap);
  const change = stats?.priceChange;
  return {
    ...parsed,
    jupiterVerified: typeof token.isVerified === 'boolean' ? token.isVerified : null,
    priceUsd: price === 0 ? null : price,
    change24hPct: typeof change === 'number' && Number.isFinite(change) ? change : null,
    mcapUsd: marketCap === 0 ? null : marketCap,
    volume24hUsd: buy === null || sell === null ? null : nonnegative(buy + sell),
  };
}

function nonnegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function parseJupiterSwapTokens(input: readonly unknown[], limit: number): readonly TrendingSwapToken[] {
  const tokens = new Map<string, TrendingSwapToken>();
  for (const value of input.slice(0, limit)) {
    const token = object(value);
    if (token === null) continue;
    const parsed = parseJupiterSwapToken(token);
    if (parsed !== null && !tokens.has(parsed.mint)) tokens.set(parsed.mint, parsed);
  }
  return Array.from(tokens.values());
}
