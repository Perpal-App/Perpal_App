import { phoenixClient } from './phoenixClient';
import { fetchPhoenixMarketCatalog, phoenixMarketAcceptsOrders } from './phoenixMarketData';

export type PhoenixOrderStatus = 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'rejected';

export function phoenixOrderKey(order: { readonly symbol: string; readonly orderId: string | null }): string {
  return `${order.symbol}:${order.orderId}`;
}

export type PhoenixMarketSetting = {
  readonly leverage: number;
  readonly marginMode: 'cross' | 'isolated';
};

// Phoenix sets the size-dependent margin tiers at the exchange. Leverage in the ticket sizes
// the order; it does not write a protocol leverage preference.
export async function fetchPhoenixMarketSetting(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly maxLeverage: number;
  readonly signal?: AbortSignal | undefined;
  readonly symbol: string;
}): Promise<PhoenixMarketSetting> {
  const market = await phoenixClient(input.apiOrigin).api.markets().getMarket(input.symbol);
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const tier = market.leverageTiers[0];
  if (market.symbol !== input.symbol || !phoenixMarketAcceptsOrders(market) || tier === undefined ||
      tier.maxLeverage !== input.maxLeverage) {
    throw new Error('Phoenix market leverage changed. Refresh the market.');
  }
  return { leverage: tier.maxLeverage, marginMode: market.isolatedOnly ? 'isolated' : 'cross' };
}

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
