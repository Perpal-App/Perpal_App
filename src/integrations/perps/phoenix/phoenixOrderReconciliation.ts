import { fetchPhoenixMarketCatalog } from './phoenixMarketData';

export type PhoenixOrderStatus = 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'rejected';

export function phoenixOrderKey(order: { readonly symbol: string; readonly orderId: string | null }): string {
  return `${order.symbol}:${order.orderId}`;
}

export type PhoenixMarketSetting = {
  readonly leverage: number;
  readonly marginMode: 'cross' | 'isolated';
};

export async function fetchPhoenixMarginSettings(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<ReadonlyMap<string, PhoenixMarketSetting>> {
  const { markets } = await fetchPhoenixMarketCatalog(input.apiOrigin);
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  return new Map(markets.map((market) => [market.venueRef, {
    leverage: market.maxLeverage, marginMode: market.isolatedOnly ? 'isolated' : 'cross',
  }]));
}
