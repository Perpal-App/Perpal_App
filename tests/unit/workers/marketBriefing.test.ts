import { parseCoinGeckoNews, parsePublicMarketBriefing, selectTokenNews } from '../../../workers/gateway/src/marketBriefing';

it('keeps news for the exact CoinGecko ID and removes older and duplicate stories', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const article = (id: string, url: string, postedAt: string, type = 'news') => ({
    title: 'Market coverage', url: `https://example.com/${url}`, posted_at: postedAt,
    source_name: 'Publisher', related_coin_ids: [id], type,
  });
  const matchingDate = '2026-12-07T12:00:00Z';
  const feed = parseCoinGeckoNews([
    article('useless-3', 'related?utm_source=feed', matchingDate),
    article('useless-3', 'related', matchingDate),
    article('useless-coin', 'same-ticker', matchingDate),
    article('useless-3', 'guide', matchingDate, 'guide'),
    article('useless-3', 'older', '2026-10-02T12:00:00Z'),
  ], now);
  expect(selectTokenNews(feed, 'useless-3', now).map((item) => item.url))
    .toEqual(['https://example.com/related?utm_source=feed']);
});

it('normalizes public RSS news and keeps timed high-impact U.S. events within 30 days either way', () => {
  const now = Date.parse('2026-08-08T12:00:00Z');
  const rss = (title: string, url: string, description: string) => `
    <rss><channel><item>
      <title><![CDATA[${title}]]></title>
      <link>${url}</link>
      <description><![CDATA[${description}]]></description>
      <pubDate>Sat, 08 Aug 2026 11:00:00 GMT</pubDate>
    </item></channel></rss>`;
  const result = parsePublicMarketBriefing(
    rss('Crypto derivatives volume rises', 'https://example.com/perps', 'Perpetual futures markets move.'),
    rss('Stocks rise after earnings', 'https://example.com/stocks', 'U.S. shares advanced.'),
    rss('FOMC issues its statement', 'https://example.com/fed', 'Monetary policy update.'),
    {
      data_quality: { is_official: true, is_stale: false },
      data: [
        {
          announcement_datetime: Date.parse('2026-07-29T18:00:00Z') / 1_000,
          event_importance: 'high',
          name: 'Federal Funds Target Range Upper Bound',
          time_announced: true,
        },
        {
          announcement_datetime: Date.parse('2026-07-08T12:30:00Z') / 1_000,
          event_importance: 'high',
          name: 'Outside the history window',
        },
        {
          announcement_datetime: Date.parse('2026-08-07T04:00:00Z') / 1_000,
          event_importance: 'high',
          name: 'Date only',
          time_announced: false,
        },
        {
          announcement_datetime: Date.parse('2026-08-12T12:30:00Z') / 1_000,
          event_importance: 'high',
          name: 'CPI Inflation Rate YoY',
        },
        {
          announcement_datetime: Date.parse('2026-08-13T12:30:00Z') / 1_000,
          event_importance: 'low',
          name: 'Initial Jobless Claims',
        },
      ],
    },
    now,
  );

  expect(result.news.map((article) => article.category)).toEqual([
    'perps',
    'markets',
    'fed',
  ]);
  expect(result.events).toEqual([{
    actual: null,
    estimate: null,
    event: 'Federal Funds Target Range Upper Bound',
    previous: null,
    scheduledAtMs: Date.parse('2026-07-29T18:00:00Z'),
    unit: null,
  }, {
    actual: null,
    estimate: null,
    event: 'CPI Inflation Rate YoY',
    previous: null,
    scheduledAtMs: Date.parse('2026-08-12T12:30:00Z'),
    unit: null,
  }]);
});

it('keeps CoinGecko first, merges duplicate RSS excerpts, and preserves the RSS fallback', () => {
  const now = Date.parse('2026-08-08T12:00:00Z');
  const image = 'https://assets.coingecko.com/articles/images/example.png';
  const story = {
    title: 'Solana update',
    url: 'https://example.com/solana/?utm_source=coingecko',
    image,
    posted_at: '2026-08-08T10:00:00Z',
    type: 'news',
    source_name: 'CoinDesk',
    related_coin_ids: ['solana', 'solana', 'INVALID'],
  };
  const primary = parseCoinGeckoNews([story, { ...story, type: 'guide' }, { ...story, url: 'http://example.com' }], now);
  const fallback = `<rss><item><title>Solana update</title><link>https://example.com/solana</link>
    <description>Publisher excerpt.</description><pubDate>Sat, 08 Aug 2026 11:00:00 GMT</pubDate></item>
    <item><title>Another story</title><link>https://example.com/another</link>
    <pubDate>Sat, 08 Aug 2026 11:30:00 GMT</pubDate></item></rss>`;
  const combined = parsePublicMarketBriefing(fallback, null, null, null, now, primary);

  expect(combined.news).toHaveLength(2);
  expect(combined.news[0]).toMatchObject({ provider: 'coingecko', imageUrl: image, relatedCoinIds: ['solana'], summary: 'Publisher excerpt.' });
  expect(combined.news[1]?.headline).toBe('Another story');
  expect(parsePublicMarketBriefing(fallback, null, null, null, now, []).news).toHaveLength(2);
});

it('keeps crypto and market headlines from MarketWatch and skips personal advice', () => {
  const now = Date.parse('2026-08-08T12:00:00Z');
  const rss = [
    ['He wants to play golf. Do I go to battle over this?', 'golf'],
    ['Bitcoin ETFs report new inflows', 'bitcoin'],
    ['Stocks rise after earnings', 'stocks'],
  ].map(([headline, slug]) => `<item><title>${headline}</title><link>https://example.com/${slug}</link>
    <pubDate>Sat, 08 Aug 2026 11:00:00 GMT</pubDate></item>`).join('');
  const briefing = parsePublicMarketBriefing(null, rss, null, null, now);

  expect(briefing.news.map(({ category, url }) => [category, url])).toEqual([
    ['crypto', 'https://example.com/bitcoin'],
    ['markets', 'https://example.com/stocks'],
  ]);
});
