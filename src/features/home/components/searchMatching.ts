import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';

import { searchCategory } from './searchCategories';

const ALIASES = [
  ['bitcoin', 'btc'], ['ethereum', 'ether', 'eth'], ['solana', 'sol'],
  ['dogecoin', 'doge'], ['ripple', 'xrp'], ['meme', 'memes', 'memecoin', 'memecoins'],
] as const;
const TERMS = new Map<string, readonly string[]>();
for (const group of ALIASES) for (const term of group) TERMS.set(term, group);

const QUALIFIERS = new Set(['news', 'headlines', 'token', 'tokens', 'coin', 'coins', 'spot', 'perp', 'perps', 'perpetual', 'perpetuals']);
const ADDRESS_OR_SIGNATURE = /(?:^|[^\p{L}\p{N}])[1-9A-HJ-NP-Za-km-z]{32,88}(?=$|[^\p{L}\p{N}])/u;

export function tokenMintFromSearch(value: string): string | null {
  const input = value.trim();
  if (isSwapMint(input)) return input;
  const link = /^https:\/\/solscan\.io\/token\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?(?:\?[^#\s]*)?(?:#[^\s]*)?$/iu.exec(input);
  if (!isSwapMint(link?.[1])) return null;
  const cluster = new URL(input).searchParams.get('cluster');
  return cluster === null || cluster === 'mainnet' || cluster === 'mainnet-beta' ? link[1] : null;
}

export function normalizeSearchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/\bmeme\s+coins?\b/gu, 'memecoin').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
}

export function globalSearchIntent(input: string) {
  const mint = tokenMintFromSearch(input);
  const text = normalizeSearchText(input);
  const words = text === '' ? [] : text.split(' ');
  const topicWords = words.filter((word, index) => (index !== 0 && index !== words.length - 1) || !QUALIFIERS.has(word));
  const topic = topicWords.length > 0 ? topicWords.join(' ') : text;
  const directCategory = searchCategory(text);
  const category = { ...directCategory, tokens: directCategory.tokens ?? searchCategory(topic).tokens };
  // Only an explicit mint lookup should send an address. Prose with a pasted link or signature stays local.
  const tokenQuery = mint === null && !/(?:https?:\/\/|solana:)/iu.test(input) && !ADDRESS_OR_SIGNATURE.test(input) ? topic : '';
  return { mint, text, category, tokenQuery, match: searchMatcher(text), matchTopic: searchMatcher(topic) };
}

/** Match every query word, with aliases checked independently for each word. */
export function searchMatcher(query: string): (...fields: readonly string[]) => number {
  const phrase = normalizeSearchText(query);
  const terms = phrase === '' ? [] : phrase.split(' ');
  return (...fields) => {
    if (terms.length === 0) return 0;
    const normalized = fields.map(normalizeSearchText);
    if (normalized.includes(phrase)) return 100;
    const words = normalized.join(' ').split(' ');
    let score = 0;
    for (const term of terms) {
      const aliases = TERMS.get(term);
      if (words.includes(term)) score += 4;
      else if (aliases !== undefined && words.some((word) => aliases.includes(word))) score += 3;
      else if (aliases === undefined && words.some((word) => word.startsWith(term))) score += 2;
      else if (aliases === undefined && term.length >= 4 && words.some((word) => word.includes(term))) score += 1;
      else return 0;
    }
    return score;
  };
}

export function rankSearchResults<T>(
  items: readonly T[], rank: (item: T) => number, limit = items.length, prioritize?: (item: T) => boolean,
): T[] {
  return items.map((item) => ({ item, score: rank(item), priority: prioritize?.(item) === true ? 1 : 0 }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.priority - a.priority || b.score - a.score)
    .slice(0, limit)
    .map(({ item }) => item);
}
