import { globalSearchIntent, rankSearchResults, tokenMintFromSearch } from '@/features/home/components/searchMatching';

const MINT = 'So11111111111111111111111111111111111111112';

it('keeps normal search active alongside a category feed', () => {
  const meme = globalSearchIntent('MeMe');
  expect(meme.category.tokens).toBe('memes');
  expect(meme.tokenQuery).toBe('meme');
  expect(meme.match('Meme coins gain this week')).toBeGreaterThan(0);
  expect(meme.match('Treasury yields rise')).toBe(0);

  const scoped = globalSearchIntent('meme news');
  expect(scoped.category.tokens).toBe('memes');
  expect(scoped.matchTopic('Memecoin volume rises')).toBeGreaterThan(0);
  expect(globalSearchIntent('market news').category.allNews).toBe(true);
});

it('ranks exact tickers over related names and avoids unrelated short substrings', () => {
  const meme = globalSearchIntent('$MEME');
  const rows = [{ symbol: 'OTHER', name: 'The Memecoin' }, { symbol: 'MEME', name: 'Meme' }];
  expect(rankSearchResults(rows, (row) => meme.matchTopic(row.symbol, row.name))[0]?.symbol).toBe('MEME');

  const market = globalSearchIntent('Bitcoin ETH news');
  expect(market.matchTopic('BTC and Ethereum lead markets')).toBeGreaterThan(0);
  expect(market.matchTopic('BTC and ethics lead debates')).toBe(0);
  expect(globalSearchIntent('BTC/USD').match('BTC-USD')).toBeGreaterThan(0);
});

it('puts verified matches first before applying the result limit', () => {
  const { matchTopic } = globalSearchIntent('pepe');
  const rows = [
    { symbol: 'PEPE', name: 'Pepe', verified: false },
    { symbol: 'PF', name: 'Pepe the Frog', verified: true },
    { symbol: 'SOL', name: 'Solana', verified: true },
  ];
  expect(rankSearchResults(rows, (row) => matchTopic(row.symbol, row.name), 1, (row) => row.verified))
    .toEqual([rows[1]]);
});

it('accepts copied Solscan token links and keeps embedded addresses off the name endpoint', () => {
  const link = `https://solscan.io/token/${MINT}?utm_source=wallet#holders`;
  expect(globalSearchIntent(link).mint).toBe(MINT);
  expect(tokenMintFromSearch(`${link.split('?')[0]}?cluster=devnet`)).toBeNull();
  expect(tokenMintFromSearch(`https://example.com/token/${MINT}`)).toBeNull();
  expect(globalSearchIntent(`wallet receipt ${MINT}`).tokenQuery).toBe('');
  expect(globalSearchIntent('history').tokenQuery).toBe('history');
});
