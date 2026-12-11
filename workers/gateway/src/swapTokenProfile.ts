import {
  isCoinGeckoCoinId, tokenProfileLink, type SwapTokenProfile,
} from '../../../src/integrations/solana/swapTokenCatalogProtocol';

import { JSON_HEADERS } from './gatewayResponses';
import { readJsonBody } from './http';
import type { WorkerWaitUntilContext } from './marketBriefingHandler';
import { object } from './swapTokenMetadata';

type ListedProfile = Required<Pick<
  SwapTokenProfile, 'description' | 'website' | 'twitter' | 'telegram' | 'discord' | 'farcaster' | 'zora' | 'reddit'
>>;

function description(value: unknown): string | null {
  return typeof value === 'string'
    ? value.slice(0, 4_096).replace(/<[^>]*>/gu, ' ').replace(/&(?:nbsp|#160);/gu, ' ')
      .replace(/\s+/gu, ' ').trim().slice(0, 280) || null : null;
}

function handle(value: unknown): string | null {
  const clean = typeof value === 'string' ? value.trim().replace(/^@/u, '') : '';
  return /^[A-Za-z0-9_]{1,32}$/u.test(clean) ? clean : null;
}

export function parseSwapTokenProfile(info: Record<string, unknown>, holders: Record<string, unknown> | null): SwapTokenProfile {
  const text = (value: unknown, max: number) => typeof value === 'string'
    ? value.replace(/\s+/gu, ' ').trim().slice(0, max) || null : null;
  const sites = Array.isArray(info.websites) ? info.websites.slice(0, 8) : [];
  const score = info.gt_score;
  const holderCount = holders?.count;
  const creatorShare = info.developer_holding_percentage;
  const developer = typeof creatorShare === 'number' ? creatorShare
    : typeof creatorShare === 'string' && /^\d{1,3}(?:\.\d{1,64})?$/u.test(creatorShare) ? Number(creatorShare) : NaN;
  return {
    description: description(info.description),
    website: sites.map((site) => tokenProfileLink(site)).find((site) => site !== null) ?? null,
    twitter: handle(info.twitter_handle),
    telegram: handle(info.telegram_handle),
    coinGeckoId: isCoinGeckoCoinId(info.coingecko_coin_id) ? info.coingecko_coin_id : null,
    discord: tokenProfileLink(info.discord_url, 'discord'),
    farcaster: tokenProfileLink(info.farcaster_url, 'farcaster'),
    zora: tokenProfileLink(info.zora_url, 'zora'),
    verified: typeof info.gt_verified === 'boolean' ? info.gt_verified : null,
    trustScore: typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null,
    holderCount: typeof holderCount === 'number' && Number.isSafeInteger(holderCount) && holderCount >= 0 ? holderCount : null,
    developerPct: Number.isFinite(developer) && developer >= 0 && developer <= 100 ? developer : null,
    categories: (Array.isArray(info.categories) ? info.categories : [])
      .flatMap((category) => { const value = text(category, 24); return value === null ? [] : [value]; }).slice(0, 3),
  };
}

function listedProfile(payload: unknown, coinId: string, mint: string): ListedProfile | null {
  const data = object(payload);
  if (data?.id !== coinId || object(data.platforms)?.solana !== mint) return null;
  const links = object(data.links);
  const sites = Array.isArray(links?.homepage) ? links.homepage.slice(0, 8) : [];
  const chats = Array.isArray(links?.chat_url) ? links.chat_url.slice(0, 8) : [];
  const social = (platform: 'discord' | 'farcaster' | 'zora') =>
    chats.map((url) => tokenProfileLink(url, platform)).find((url) => url !== null) ?? null;
  return {
    description: description(object(data.description)?.en),
    website: sites.map((site) => tokenProfileLink(site)).find((site) => site !== null) ?? null,
    twitter: handle(links?.twitter_screen_name),
    telegram: handle(links?.telegram_channel_identifier),
    discord: social('discord'),
    farcaster: social('farcaster'),
    zora: social('zora'),
    reddit: tokenProfileLink(links?.subreddit_url, 'reddit'),
  };
}

export async function enrichSwapTokenProfile(input: {
  readonly context: WorkerWaitUntilContext;
  readonly headers: Record<string, string>;
  readonly mint: string;
  readonly origin: string;
  readonly profile: SwapTokenProfile;
  readonly signal: AbortSignal;
}): Promise<SwapTokenProfile> {
  const { context, headers, mint, origin, profile } = input;
  const coinId = profile.coinGeckoId;
  if (!isCoinGeckoCoinId(coinId)) return profile;
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(1_500)]);
  const upstream = new URL(`/api/v3/coins/${coinId}`, origin);
  for (const field of ['localization', 'tickers', 'market_data', 'community_data', 'developer_data', 'sparkline']) {
    upstream.searchParams.set(field, 'false');
  }
  const cacheUrl = new URL(upstream);
  cacheUrl.searchParams.set('solana_mint', mint);
  const key = new Request(cacheUrl);
  const cache = await caches.open('perpal-coingecko-socials-v1');
  const cached = await cache.match(key);
  let listed: ListedProfile | null;
  if (cached !== undefined) {
    listed = await cached.json() as ListedProfile | null;
  } else {
    const response = await fetch(upstream, { headers: { ...headers, accept: 'application/json' }, redirect: 'manual', signal });
    if (!response.ok) return profile;
    const body = await readJsonBody(response, 96 * 1024);
    if (!body.ok) return profile;
    listed = listedProfile(body.payload, coinId, mint);
    context.waitUntil(cache.put(key, new Response(JSON.stringify(listed), {
      headers: { ...JSON_HEADERS, 'cache-control': 'public, max-age=900' },
    })).catch(() => undefined));
  }
  if (listed === null) return profile;
  return {
    ...profile,
    description: profile.description ?? listed.description,
    website: profile.website ?? listed.website,
    twitter: profile.twitter ?? listed.twitter,
    telegram: profile.telegram ?? listed.telegram,
    discord: profile.discord ?? listed.discord,
    farcaster: profile.farcaster ?? listed.farcaster,
    zora: profile.zora ?? listed.zora,
    reddit: listed.reddit ?? null,
  };
}
