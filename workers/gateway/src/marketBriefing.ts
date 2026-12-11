import type { NewsToken } from '../../../src/integrations/market-data/newsTokenProtocol';
import { TOKEN_NEWS_AGE_MS, TOKEN_NEWS_LIMIT } from '../../../src/integrations/solana/swapTokenCatalogProtocol';

export type BriefingArticle = {
  readonly category: 'crypto' | 'perps' | 'us-crypto' | 'fed' | 'markets';
  readonly headline: string;
  readonly publishedAtMs: number;
  readonly source: string;
  readonly summary: string | null;
  readonly url: string;
  readonly author?: string | null;
  readonly imageUrl?: string | null;
  readonly relatedCoinIds?: readonly string[];
  readonly relatedTokens?: readonly NewsToken[];
  readonly provider?: 'coingecko';
};

export type BriefingEvent = {
  readonly actual: string | null;
  readonly estimate: string | null;
  readonly event: string;
  readonly previous: string | null;
  readonly scheduledAtMs: number;
  readonly unit: string | null;
};

export type MarketBriefing = {
  readonly events: readonly BriefingEvent[];
  readonly fetchedAtMs: number;
  readonly news: readonly BriefingArticle[];
  readonly source: string;
};

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1_000;
const MARKET_HEADLINE = /\b(?:stocks?|markets?|equit(?:y|ies)|futures|bonds?|treasur(?:y|ies)|inflation|earnings|indices|s&p|dow jones|nasdaq|economy|tariffs?|commodities|oil prices?|gold prices?)\b/iu;
const CRYPTO_TOPIC = /\b(?:crypto(?:currency|currencies)?|bitcoin|ethereum|solana|blockchain|stablecoins?|digital assets?)\b/iu;

/**
 * Builds the briefing from whichever sources answered. A feed that failed is passed as `null` and
 * simply contributes nothing, so one rate-limited source (CoinDesk answers 429 under load) no longer
 * takes the whole briefing down. It still fails when no news feed returned a valid article.
 */
export function parsePublicMarketBriefing(
  cryptoRss: string | null,
  marketsRss: string | null,
  fedRss: string | null,
  calendar: unknown,
  nowMs: number,
  primaryNews: readonly BriefingArticle[] = [],
): MarketBriefing {
  const rssNews = [
    ...parseRssFeed(cryptoRss ?? '', 'crypto', 'CoinDesk'),
    ...parseRssFeed(marketsRss ?? '', 'markets', 'MarketWatch'),
    ...parseRssFeed(fedRss ?? '', 'fed', 'Federal Reserve'),
  ].sort((left, right) => right.publishedAtMs - left.publishedAtMs);
  const fallback = new Map(rssNews.map((article) => [articleKey(article.url), article]));
  const merged = new Map<string, BriefingArticle>();
  for (const article of primaryNews) {
    const key = articleKey(article.url);
    if (!merged.has(key)) {
      merged.set(key, { ...article, summary: article.summary ?? fallback.get(key)?.summary ?? null });
    }
  }
  for (const article of rssNews) {
    const key = articleKey(article.url);
    if (!merged.has(key)) merged.set(key, article);
  }
  const news = [...merged.values()].slice(0, 40);

  if (news.length === 0) {
    throw new Error('News sources returned no valid articles.');
  }

  const events = parseEconomicCalendar(calendar, nowMs);
  return {
    events: events ?? [],
    fetchedAtMs: nowMs,
    news,
    source: [
      primaryNews.length > 0 ? 'CoinGecko' : null,
      cryptoRss === null ? null : 'CoinDesk',
      marketsRss === null ? null : 'MarketWatch',
      fedRss === null ? null : 'Federal Reserve',
      events === null ? null : 'FXMacroData',
    ].filter((name) => name !== null).join(' · '),
  };
}

/** Null means the provider has not supplied a current official calendar. */
export function parseEconomicCalendar(calendar: unknown, nowMs: number): readonly BriefingEvent[] | null {
  const root = record(calendar);
  const quality = record(root.data_quality);
  if (quality.is_official !== true || quality.is_stale === true || !Array.isArray(root.data)) return null;
  return array(root.data)
    .flatMap((value) => {
      const item = record(value);
      const event = text(item.name, 160);
      const scheduledAtMs = unixTimeMs(item.announcement_datetime)
        ?? utcTime(item.announcement_datetime_utc);

      if (
        event === null ||
        scheduledAtMs === null ||
        item.time_announced === false ||
        item.release_time_assumed === true ||
        // The last thirty days as well as the next, so past releases can be read against the market.
        scheduledAtMs < nowMs - THIRTY_DAYS_MS ||
        scheduledAtMs > nowMs + THIRTY_DAYS_MS ||
        item.event_importance !== 'high'
      ) {
        return [];
      }

      return [{
        actual: null,
        estimate: null,
        event,
        previous: null,
        scheduledAtMs,
        unit: null,
      } satisfies BriefingEvent];
    })
    .sort((left, right) => left.scheduledAtMs - right.scheduledAtMs)
    .slice(-40);

}

export function parseCoinGeckoNews(value: unknown, nowMs: number): readonly BriefingArticle[] {
  return array(value).slice(0, 20).flatMap((value): BriefingArticle[] => {
    const item = record(value);
    const headline = text(item.title, 240);
    const publishedAtMs = utcTime(item.posted_at);
    const source = text(item.source_name, 80);
    const url = httpsUrl(item.url);
    if (item.type !== 'news' || headline === null || publishedAtMs === null ||
        publishedAtMs <= 0 || publishedAtMs > nowMs + 60_000 || source === null || url === null) return [];
    const picture = httpsUrl(item.image);
    const imageHost = picture === null ? '' : new URL(picture).hostname;
    const relatedCoinIds = [...new Set(array(item.related_coin_ids).filter((id): id is string =>
      typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/u.test(id)))].slice(0, 12);
    return [{
      author: text(item.author, 120),
      category: classifyArticle('crypto', headline),
      headline,
      imageUrl: imageHost === 'assets.coingecko.com' || imageHost === 'coin-images.coingecko.com' ? picture : null,
      provider: 'coingecko',
      publishedAtMs,
      relatedCoinIds,
      source,
      summary: null,
      url,
    }];
  }).sort((left, right) => right.publishedAtMs - left.publishedAtMs);
}

function articleKey(value: string): string {
  const url = new URL(value);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/iu.test(key)) url.searchParams.delete(key);
  }
  url.pathname = url.pathname.replace(/\/+$/u, '') || '/';
  return url.toString();
}

export function selectTokenNews(articles: readonly BriefingArticle[], coinId: string, nowMs: number): readonly BriefingArticle[] {
  const matches = new Map<string, BriefingArticle>();
  for (const article of articles) {
    if (!article.relatedCoinIds?.includes(coinId) || article.publishedAtMs < nowMs - TOKEN_NEWS_AGE_MS) continue;
    const key = articleKey(article.url);
    if (!matches.has(key)) matches.set(key, article);
    if (matches.size === TOKEN_NEWS_LIMIT) break;
  }
  return [...matches.values()];
}

function parseRssFeed(
  xml: string,
  feed: 'crypto' | 'markets' | 'fed',
  source: string,
): BriefingArticle[] {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/giu)].flatMap((match) => {
    const item = match[1] ?? '';
    const headline = element(item, 'title', 240);
    const publishedAtMs = utcTime(element(item, 'pubDate', 80));
    const url = httpsUrl(element(item, 'link', 2_048));

    if (headline === null || publishedAtMs === null || url === null) return [];

    const summary = element(item, 'description', 480);
    const category = classifyArticle(feed, feed === 'markets' ? headline : `${headline} ${summary ?? ''}`);
    if (feed === 'markets' && category === 'markets' && !MARKET_HEADLINE.test(headline)) return [];
    return [{
      category,
      headline,
      publishedAtMs,
      source,
      summary,
      url,
    }];
  });
}

function classifyArticle(
  feed: 'crypto' | 'markets' | 'fed',
  value: string,
): BriefingArticle['category'] {
  if (feed === 'fed') return 'fed';

  const normalized = value.toLowerCase();

  if (feed === 'crypto' || CRYPTO_TOPIC.test(value) || /\b(?:BTC|ETH|SOL|XRP)\b/u.test(value)) {
    if (/\b(perpetuals?|perps?|futures?|derivatives?)\b/u.test(normalized)) {
      return 'perps';
    }
    if (/\b(sec|cftc|congress|u\.s\.|united states)\b/u.test(normalized)) {
      return 'us-crypto';
    }
    return 'crypto';
  }

  return /\b(federal reserve|fomc|jerome powell|fed rate)\b/u.test(normalized)
    ? 'fed'
    : 'markets';
}

function element(xml: string, name: string, maxLength: number): string | null {
  const match = new RegExp(
    `<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`,
    'iu',
  ).exec(xml);

  if (match === null) return null;
  return text(decodeXml(match[1] ?? '').replace(/<[^>]+>/gu, ' '), maxLength);
}

function decodeXml(value: string): string {
  const raw = value.replace(/^\s*<!\[CDATA\[/u, '').replace(/\]\]>\s*$/u, '');
  return raw.replace(/&(#x[\da-f]+|#\d+|amp|apos|gt|lt|quot);/giu, (_entity, code: string) => {
    const named: Readonly<Record<string, string>> = {
      amp: '&', apos: "'", gt: '>', lt: '<', quot: '"',
    };
    const normalized = code.toLowerCase();

    if (named[normalized] !== undefined) return named[normalized];

    const point = normalized.startsWith('#x')
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
      ? String.fromCodePoint(point)
      : '';
  });
}

function unixTimeMs(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value * 1_000
    : null;
}

function utcTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2_048) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.username.length === 0 && parsed.password.length === 0
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function text(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const result = value.replace(/\s+/gu, ' ').trim();
  return result.length > 0 && result.length <= maxLength ? result : null;
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
