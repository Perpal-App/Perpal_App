import { isSwapTokenDecimals, type SwapToken } from '../../../src/integrations/solana/stablecoinSwapTypes';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';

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

export function parseJupiterSwapTokens(input: readonly unknown[], limit: number): readonly SwapToken[] {
  const tokens = new Map<string, SwapToken>();
  for (const value of input.slice(0, limit)) {
    const token = object(value);
    if (token === null) continue;
    const parsed = parseSwapToken(token.id, token.symbol, token.name, token.icon, token.decimals);
    if (parsed !== null && !tokens.has(parsed.mint)) tokens.set(parsed.mint, parsed);
  }
  return Array.from(tokens.values());
}
