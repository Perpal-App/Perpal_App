import type { TrendingSwapSource } from '@/integrations/solana/swapTokenCatalogProtocol';

/** Extra matches to include when a query names a category. */
export type SearchCategory = {
  readonly tokens: TrendingSwapSource | null;
  readonly allNews: boolean;
  /** `all` every release; `fed` only the Fed's (FOMC, rate decisions, the press conference). */
  readonly events: 'all' | 'fed' | null;
  readonly allPerps: boolean;
};

const NONE: SearchCategory = { tokens: null, allNews: false, events: null, allPerps: false };

export function searchCategory(query: string): SearchCategory {
  const q = query.toLowerCase().trim();
  if (q === '') return NONE;
  if (/^(?:solana )?(?:meme|memes|memecoins?|meme coins?)$/u.test(q)) return { ...NONE, tokens: 'memes' };
  if (/^(trending|trending coins?|trending tokens?|hot|hot coins?)$/u.test(q)) return { ...NONE, tokens: 'trending' };
  if (/^(top traded|most traded|traded|volume)$/u.test(q)) return { ...NONE, tokens: 'traded' };
  if (/^(news|market news|headlines|crypto news)$/u.test(q)) return { ...NONE, allNews: true };
  if (/^(fed|fed decision|fomc|rate decision|rates|interest rates?)$/u.test(q)) return { ...NONE, events: 'fed' };
  if (/^(events?|calendar|releases?|macro|economic calendar)$/u.test(q)) return { ...NONE, events: 'all' };
  if (/^(perps?|perpetuals?|futures|markets?)$/u.test(q)) return { ...NONE, allPerps: true };
  return NONE;
}

/** Whether a release is the Fed's own: the rate decision, its range, the FOMC and its press conference. */
export function isFedEvent(name: string): boolean {
  return /\b(fomc|federal funds|fed\b|federal reserve|interest rate)/iu.test(name);
}

