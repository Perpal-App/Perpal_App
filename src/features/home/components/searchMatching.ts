import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';

export function tokenMintFromSearch(value: string): string | null {
  const input = value.trim();
  if (isSwapMint(input)) return input;
  const link = /^https:\/\/solscan\.io\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/iu.exec(input);
  return isSwapMint(link?.[1]) ? link[1] : null;
}

export function searchWords(value: string) {
  return value.toLowerCase().trim().split(/\s+/u).filter(Boolean);
}

export function matchesSearch(words: readonly string[], ...fields: readonly string[]) {
  const text = fields.join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}
