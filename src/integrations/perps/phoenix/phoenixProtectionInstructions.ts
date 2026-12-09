import {
  buildCancelConditionalOrderIx, buildTakeProfitStopLossTriggerOrders, decodeConditionalOrderCollection,
  Side, symbol, ticks, type Authority, type ExchangeMarketConfig, type MarketAddress, type PhoenixClient,
} from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';

import { phoenixFormatTicks, type PhoenixMarketSnapshot } from './phoenixMarketData';
import { parseDecimal, validateTriggerPrice, type PhoenixOrderSide } from './phoenixOrderValidation';
import { phoenixInstruction, type PhoenixRpc } from './phoenixTransactions';

export type PhoenixProtectionPrices = { readonly takeProfit: string; readonly stopLoss: string };
export const EMPTY_PHOENIX_PROTECTION: PhoenixProtectionPrices = { takeProfit: '', stopLoss: '' };

type ProtectionInput = PhoenixRpc & {
  readonly client: PhoenixClient;
  readonly account: string;
  readonly market: ExchangeMarketConfig;
  readonly subaccountIndex: number;
  readonly side: PhoenixOrderSide;
};

/** Read the collection attached to this specific trader PDA. */
export async function readPhoenixProtection(input: ProtectionInput, positionSequenceNumber?: string) {
  const authority = input.account as Authority;
  const trader = await input.client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex: input.subaccountIndex });
  const address = await input.client.pda.getConditionalOrdersAddress({ traderAccount: trader });
  const program = input.client.pda.getProgramAddress();
  const { value } = await signedSolanaRpc<{ readonly value: null | {
    readonly owner: string; readonly data: readonly [string, 'base64'];
  } }>({ ...input, method: 'getAccountInfo', params: [address, { encoding: 'base64', commitment: 'confirmed' }] });
  if (value !== null && value.owner !== program) throw new Error('Invalid Phoenix TP/SL account.');
  const collection = value === null ? null : decodeConditionalOrderCollection(base64.decode(value.data[0]));
  if (collection !== null && collection.header.traderKey !== trader) throw new Error('TP/SL account changed.');
  const relevant = collection?.activeOrderIndices.flatMap((index) => {
    const order = collection.orders[index];
    if (!order?.isActive || order.assetId !== input.market.assetId) return [];
    const triggers = [order.greaterTriggerOrder, order.lessTriggerOrder].filter((trigger) => trigger.isActive);
    if (positionSequenceNumber !== undefined && order.orderId === null && !triggers.some((trigger) =>
      BigInt(trigger.positionSequenceNumber) === BigInt(positionSequenceNumber))) return [];
    return [{ index, order }];
  }) ?? [];
  const current = relevant[0];
  if (relevant.length > 1 || current?.order.orderId != null ||
      (current !== undefined && (!current.order.usePercent || current.order.percent !== 100))) {
    throw new Error('Manage multiple TP/SL levels on Phoenix.');
  }
  const greater = current?.order.greaterTriggerOrder;
  const less = current?.order.lessTriggerOrder;
  const price = (trigger: typeof greater) => trigger?.isActive === true
    ? phoenixFormatTicks(trigger.triggerPrice, input.market) : '';
  return {
    authority, trader, address, program, exists: collection !== null, current,
    revision: collection === null ? null : JSON.stringify(collection.header.sequenceNumber, (_, value) =>
      typeof value === 'bigint' ? value.toString() : value),
    prices: input.side === 'long' ? { takeProfit: price(greater), stopLoss: price(less) }
      : { takeProfit: price(less), stopLoss: price(greater) },
  };
}

export function phoenixProtectionPrices(
  prices: PhoenixProtectionPrices, market: ExchangeMarketConfig, side: PhoenixOrderSide, mark: PhoenixMarketSnapshot,
): PhoenixProtectionPrices {
  const { baseUnits, decimals } = mark.price;
  const tickSize = phoenixFormatTicks(1n, market);
  return {
    takeProfit: prices.takeProfit.trim() === '' ? '' : validateTriggerPrice(prices.takeProfit, 'Take-profit', side, 'take-profit', baseUnits, tickSize, decimals),
    stopLoss: prices.stopLoss.trim() === '' ? '' : validateTriggerPrice(prices.stopLoss, 'Stop-loss', side, 'stop-loss', baseUnits, tickSize, decimals),
  };
}

export async function buildPhoenixProtectionInstructions(input: ProtectionInput & {
  readonly state: Awaited<ReturnType<typeof readPhoenixProtection>>;
  readonly prices: PhoenixProtectionPrices;
}) {
  const { client, market, state, prices } = input;
  const config = { authority: state.authority, traderPdaIndex: 0, traderSubaccountIndex: input.subaccountIndex };
  const hasPrices = prices.takeProfit !== '' || prices.stopLoss !== '';
  const createsAccount = hasPrices && !state.exists;
  const instructions = [];
  let stopLossLimit: string | null = null;
  if (state.current !== undefined) {
    const [logAuthorityAddress, globalConfigurationAddress] = await Promise.all([
      client.pda.getLogAuthorityAddress(), client.pda.getGlobalConfigurationAddress(),
    ]);
    instructions.push(phoenixInstruction(buildCancelConditionalOrderIx({
      programAddress: state.program, logAuthorityAddress, globalConfigurationAddress,
      traderAccount: state.trader, traderWallet: state.authority, orderbook: market.marketPubkey as MarketAddress,
      traderConditionalOrders: state.address, conditionalOrderIndex: state.current.index,
      disableFirst: true, disableSecond: true,
    })));
  }
  if (createsAccount) instructions.push(phoenixInstruction(await client.ixs.buildCreateConditionalOrdersAccount(config)));
  if (hasPrices) {
    const tickSize = parseDecimal(phoenixFormatTicks(1n, market), 10);
    const toTicks = (price: string) => price === '' ? null : ticks(parseDecimal(price, 10) / tickSize);
    const triggers = buildTakeProfitStopLossTriggerOrders({ primarySide: input.side === 'long' ? Side.Bid : Side.Ask,
      takeProfitPrice: toTicks(prices.takeProfit), stopLossPrice: toTicks(prices.stopLoss) });
    const stop = input.side === 'long' ? triggers.lessTriggerOrder : triggers.greaterTriggerOrder;
    if (stop !== null) stopLossLimit = phoenixFormatTicks(stop.executionPrice, market);
    const order = await client.ixs.buildPlacePositionConditionalOrder({
      ...config, symbol: symbol(market.symbol), sizePercent: 100, ...triggers,
    });
    const addresses = new Set<string>(order.accounts.map(({ address }) => address));
    if (!addresses.has(state.trader) || !addresses.has(state.address) || !addresses.has(market.marketPubkey)) {
      throw new Error('TP/SL destination changed.');
    }
    instructions.push(phoenixInstruction(order));
  }
  return { instructions, rentAddress: createsAccount ? state.address : null, stopLossLimit };
}
