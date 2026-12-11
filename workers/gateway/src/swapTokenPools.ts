import { parseDexImageUrl, type SwapTokenPool } from '../../../src/integrations/solana/swapTokenCatalogProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';

import { object } from './swapTokenMetadata';

const HOUR_MS = 3_600_000;
const MAX_TRADE_PAGES = 4;
const TRADE_VOLUME_DECIMALS = 18;
const USD_MICRO_DIVISOR = 10n ** BigInt(TRADE_VOLUME_DECIMALS - 6);

export function poolList(payload: Record<string, unknown> | null, mint: string, logoConfig: string | undefined): readonly SwapTokenPool[] {
  const tokenId = `solana_${mint}`;
  const providers = new Map<string, { name: string; imageUrl: string | null }>();
  let logos: Record<string, unknown> | null = null;
  if (logoConfig !== undefined) {
    try { logos = object(JSON.parse(logoConfig)); } catch { /* The provider may still include its own image. */ }
  }
  for (const entry of Array.isArray(payload?.included) ? payload.included : []) {
    const item = object(entry);
    const attributes = object(item?.attributes);
    const name = typeof attributes?.name === 'string' ? attributes.name.trim().slice(0, 40) : '';
    if (item?.type === 'dex' && typeof item.id === 'string' && name !== '') {
      providers.set(item.id, { name, imageUrl: parseDexImageUrl(attributes?.image_url) });
    }
  }
  const pools = new Map<string, SwapTokenPool & { reserve: number }>();
  for (const entry of Array.isArray(payload?.data) ? payload.data : []) {
    const candidate = object(entry);
    const pairs = object(candidate?.relationships);
    const tracksMint = object(object(pairs?.base_token)?.data)?.id === tokenId || object(object(pairs?.quote_token)?.data)?.id === tokenId;
    const attributes = object(candidate?.attributes);
    const dexId = object(object(pairs?.dex)?.data)?.id;
    if (!tracksMint || attributes === null || typeof dexId !== 'string' || !isSwapMint(attributes.address) || pools.has(attributes.address)) continue;
    const provider = providers.get(dexId);
    const brand = /^raydium-(?:clmm|cpmm|launchlab)$/u.test(dexId) ? 'raydium'
      : /^meteora-(?:dlmm|damm-v2|damm|dynamic-amm)$/u.test(dexId) ? 'meteora' : dexId;
    const liquidityUsd = unsignedDecimal(attributes.reserve_in_usd);
    pools.set(attributes.address, {
      address: attributes.address,
      dex: provider?.name ?? dexId.slice(0, 40),
      dexImageUrl: provider?.imageUrl ?? parseDexImageUrl(logos?.[brand]),
      name: typeof attributes.name === 'string' ? attributes.name.trim().slice(0, 60) || null : null,
      liquidityUsd,
      volume24hUsd: unsignedDecimal(object(attributes.volume_usd)?.h24),
      reserve: Number(liquidityUsd ?? 0),
    });
  }
  return [...pools.values()].sort((left, right) => right.reserve - left.reserve).slice(0, 5)
    .map(({ reserve: _reserve, ...pool }) => pool);
}

/** Count and sum the same swaps for the requested token and a fixed one-hour window. */
export async function readPoolTradeActivity(
  origin: string, pool: string, mint: string, asOfMs: number, fetchPage: (url: URL) => Promise<unknown>,
) {
  const url = new URL(`/api/v3/onchain/networks/solana/pools/${pool}/trades/range`, origin);
  const end = Math.floor(asOfMs / 1_000) * 1_000;
  const start = end - HOUR_MS;
  url.search = new URLSearchParams({ token: mint, from: String(start / 1_000), to: String(end / 1_000), per_page: '300' }).toString();
  const seenTrades = new Set<string>();
  const seenCursors = new Set<string>();
  let buys = 0;
  let sells = 0;
  let buyUsd = 0n;
  let sellUsd = 0n;
  for (let page = 0; page < MAX_TRADE_PAGES; page += 1) {
    const response = object(await fetchPage(url));
    const cursor = object(response?.meta)?.next_cursor;
    if (!Array.isArray(response?.data) || response.data.length > 300) return null;
    for (const value of response.data) {
      const entry = object(value);
      const trade = object(entry?.attributes);
      if (trade?.is_anomalous === true) continue;
      const at = typeof trade?.block_timestamp === 'string' ? Date.parse(trade.block_timestamp) : NaN;
      if (!Number.isFinite(at) || typeof entry?.id !== 'string' || entry.id === '') return null;
      if (at < start || at > end || seenTrades.has(entry.id)) continue;
      const buying = trade?.to_token_address === mint;
      const selling = trade?.from_token_address === mint;
      const volume = typeof trade?.volume_in_usd === 'string' ? /^(\d{1,16})(?:\.(\d{1,256}))?$/u.exec(trade.volume_in_usd) : null;
      if (buying === selling || volume === null) return null;
      const fractional = (volume[2] ?? '').slice(0, TRADE_VOLUME_DECIMALS).padEnd(TRADE_VOLUME_DECIMALS, '0');
      const units = BigInt(`${volume[1]}${fractional}`);
      seenTrades.add(entry.id);
      if (buying) { buys += 1; buyUsd += units; }
      else { sells += 1; sellUsd += units; }
    }
    if (cursor === null) return {
      buys, sells,
      volume: {
        buyUsdMicros: (buyUsd / USD_MICRO_DIVISOR).toString(),
        sellUsdMicros: (sellUsd / USD_MICRO_DIVISOR).toString(),
        fullHour: true as const,
      },
    };
    if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 2_048 || seenCursors.has(cursor)) return null;
    seenCursors.add(cursor);
    url.searchParams.set('cursor', cursor);
  }
  return null;
}

export function unsignedDecimal(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,16}(?:\.\d{1,64})?$/u.test(value) ? value : null;
}
