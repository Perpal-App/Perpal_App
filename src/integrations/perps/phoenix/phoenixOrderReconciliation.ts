import { PHOENIX_LAUNCH_MARKET, phoenixClient } from './phoenixClient';

export type PhoenixOrderStatus = 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'rejected';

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
  if (market.symbol !== PHOENIX_LAUNCH_MARKET || tier === undefined ||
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
  const market = await phoenixClient(input.apiOrigin).api.markets().getMarket(PHOENIX_LAUNCH_MARKET);
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const maxLeverage = market.leverageTiers[0]?.maxLeverage;
  if (maxLeverage === undefined) throw new Error('Phoenix market leverage is unavailable.');
  return new Map([[market.symbol, {
    leverage: maxLeverage, marginMode: market.isolatedOnly ? 'isolated' : 'cross',
  }]]);
}
