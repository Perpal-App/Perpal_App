import {
  CollateralHistoryResponseSchema,
  FillsResponseSchema,
  get,
  OrderHistoryResponseSchema,
  PhoenixHttpError,
  Side,
  TradeHistoryV2ResponseSchema,
} from '@ellipsis-labs/rise';

import { privateIdentifier } from '@/storage/privateIdentifier';

import { isPhoenixRateLimited, phoenixRetryDelay } from './phoenixApi';
import { phoenixClient } from './phoenixClient';
import { fetchPhoenixMarketCatalog, phoenixFormatLots } from './phoenixMarketData';
import { phoenixOrderKey } from './phoenixOrderReconciliation';

export type PhoenixTradeActivity = {
  readonly amount: string;
  readonly cause: 'normal' | 'market_liquidation' | 'backstop_liquidation' | 'settlement';
  readonly clientOrderId: string | null;
  readonly createdAtMs: number;
  readonly fee: string;
  readonly historyId: string;
  readonly orderId: string | null;
  readonly pnl: string;
  readonly price: string;
  readonly side: 'open_long' | 'open_short' | 'close_long' | 'close_short';
  readonly symbol: string;
  readonly transactionKey?: string;
  readonly signature?: string;
};

export type PhoenixOrderActivity = {
  readonly amount: string;
  readonly averageFilledPrice: string;
  readonly clientOrderId: string | null;
  readonly createdAtMs: number;
  readonly filledAmount: string;
  readonly initialPrice: string;
  readonly orderId: string;
  readonly orderStatus: string;
  readonly orderType: string;
  readonly reason: string | null;
  readonly reduceOnly: boolean;
  readonly side: 'ask' | 'bid';
  readonly symbol: string;
  readonly updatedAtMs: number;
};

export type PhoenixBalanceActivity = {
  readonly amount: string;
  readonly balance: string;
  readonly createdAtMs: number;
  readonly eventType: string;
};

export type PhoenixActivity = {
  readonly balances: readonly PhoenixBalanceActivity[];
  readonly incomplete: boolean;
  readonly orders: readonly PhoenixOrderActivity[];
  readonly retryAfterMs?: number;
  readonly trades: readonly PhoenixTradeActivity[];
  readonly tradesComplete?: boolean;
  readonly truncated: boolean;
};

export async function fetchPhoenixActivity(
  apiOrigin: string,
  account: string,
  signal?: AbortSignal,
  mode: 'backfill' | 'latest' = 'latest',
  _freshness: 'cached' | 'network' = 'cached',
): Promise<PhoenixActivity> {
  const api = phoenixClient(apiOrigin).api;
  const limit = mode === 'backfill' ? 100 : 25;
  const authority = `/v1/trader/${encodeURIComponent(account)}`;
  const request = signal === undefined ? {} : { signal };
  const settled = await Promise.allSettled([
    get(api, `/v1/users/${encodeURIComponent(account)}/trades_v2`, TradeHistoryV2ResponseSchema, {
      params: { trader_pda_index: 0, limit },
      ...request,
    }).catch((cause: unknown) => {
      if (signal?.aborted || (cause instanceof PhoenixHttpError && cause.status !== 404 && cause.status !== 405)) {
        throw cause;
      }
      return get(api, `${authority}/trades-history`, FillsResponseSchema, {
        params: { pdaIndex: 0, limit }, ...request,
      });
    }),
    get(api, `${authority}/order-history`, OrderHistoryResponseSchema, {
      params: { traderPdaIndex: 0, limit }, ...request,
    }),
    get(api, `${authority}/collateral-history`, CollateralHistoryResponseSchema, {
      params: { pdaIndex: 0, limit }, ...request,
    }),
    fetchPhoenixMarketCatalog(apiOrigin),
  ]);
  if (signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const [trades, orders, balances, catalog] = settled;
  const configs = catalog.status === 'fulfilled' ? catalog.value.configs : undefined;
  const histories = [trades, orders, balances];
  const missing = (result: (typeof histories)[number]): boolean =>
    result.status === 'rejected' && result.reason instanceof PhoenixHttpError && result.reason.status === 404;
  const throttled = histories.flatMap((result) => result.status === 'rejected' && isPhoenixRateLimited(result.reason)
    ? [result.reason] : []);
  if (histories.every((item) => item.status === 'rejected') && !histories.every(missing)) {
    throw throttled[0] ?? histories.find((item) => item.status === 'rejected' && !missing(item))?.reason;
  }

  let tradesComplete = trades.status === 'fulfilled' || missing(trades);
  const decodedTrades = trades.status !== 'fulfilled' ? [] : trades.value.data.flatMap((fill): PhoenixTradeActivity[] => {
    const market = configs?.get(fill.marketSymbol) ?? configs?.get(fill.marketSymbol.replace(/-PERP$/u, ''));
    if (market === undefined ||
        ![fill.baseLotsDelta, fill.baseLotsBefore, fill.baseLotsAfter].every((value) => /^-?\d+$/u.test(value))) {
      tradesComplete = false;
      return [];
    }
    const delta = BigInt(fill.baseLotsDelta);
    const before = BigInt(fill.baseLotsBefore);
    const after = BigInt(fill.baseLotsAfter);
    const reducing = delta < 0n ? before > 0n && after >= 0n : before < 0n && after <= 0n;
    const order = fill.orderSequenceNumber;
    return [{
      amount: phoenixFormatLots(delta < 0n ? -delta : delta, market.baseLotsDecimals),
      cause: fill.tradeType === 'liquidation' ? 'market_liquidation' :
        fill.tradeType === 'adl' ? 'settlement' : 'normal',
      clientOrderId: null,
      createdAtMs: ms(fill.timestamp),
      fee: fill.fees,
      historyId: fill.fillId ?? `${fill.slot}:${fill.slotIndex}:${fill.eventIndex}`,
      orderId: order !== null && Number.isSafeInteger(order) ? String(order) : null,
      pnl: fill.realizedPnl,
      price: fill.price,
      side: delta < 0n ? (reducing ? 'close_long' : 'open_short') : (reducing ? 'close_short' : 'open_long'),
      symbol: market.symbol,
      ...(fill.signature ? { signature: fill.signature, transactionKey: `solana-transaction:${privateIdentifier('solana-transaction', fill.signature)}` } : {}),
    }];
  });
  return {
    incomplete: !tradesComplete || histories.some((item) => item.status === 'rejected' && !missing(item)),
    ...(throttled.length === 0 ? {} : {
      retryAfterMs: Math.max(...throttled.map((cause) => phoenixRetryDelay(cause, 1, 2_000, 30_000))),
    }),
    truncated: mode === 'backfill' && histories.some((item) => item.status === 'fulfilled' && item.value.hasMore),
    trades: decodedTrades,
    tradesComplete,
    orders: orders.status !== 'fulfilled' ? [] : orders.value.data.flatMap((order) => {
      const createdAt = order.placedAt ?? order.completedAt;
      if (createdAt === null) return [];
      return [{
        amount: order.baseQty,
        averageFilledPrice: '0',
        clientOrderId: null,
        createdAtMs: ms(createdAt),
        filledAmount: order.filledBaseQty,
        initialPrice: order.price,
        orderId: order.orderSequenceNumber,
        orderStatus: order.status === 'active' ? 'open' : order.status,
        orderType: order.isStopLoss ? 'stop' : 'limit',
        reason: null,
        reduceOnly: order.isReduceOnly,
        side: order.side === Side.Bid ? 'bid' : 'ask',
        symbol: order.marketSymbol,
        updatedAtMs: ms(order.completedAt ?? createdAt),
      }];
    }),
    balances: balances.status !== 'fulfilled' ? [] : balances.value.data.map((row) => ({
      amount: String(row.amount),
      balance: String(row.collateralAfter),
      createdAtMs: ms(row.timestamp),
      eventType: row.eventType === 'withdrawal' ? 'withdraw' : row.eventType,
    })),
  };
}

export function mergePhoenixActivity(previous: PhoenixActivity, latest: PhoenixActivity): PhoenixActivity {
  const balances = merge(previous.balances, latest.balances, (entry) => `${entry.createdAtMs}:${entry.eventType}:${entry.amount}`);
  const orders = merge(previous.orders, latest.orders, phoenixOrderKey);
  const trades = merge(previous.trades, latest.trades, (entry) => entry.historyId);
  const incomplete = latest.incomplete;
  const truncated = previous.truncated || latest.truncated;
  // An unchanged poll should not rebuild the screen's search and row models.
  if (balances === previous.balances && orders === previous.orders && trades === previous.trades &&
      incomplete === previous.incomplete && latest.tradesComplete === previous.tradesComplete &&
      truncated === previous.truncated) return previous;
  return { ...latest, incomplete, truncated, balances, orders, trades };
}

function merge<T extends { readonly createdAtMs: number }>(
  previous: readonly T[], latest: readonly T[], key: (row: T) => string,
): readonly T[] {
  const rows = new Map(previous.map((row) => [key(row), row]));
  let changed = rows.size !== previous.length;
  for (const row of latest) {
    const id = key(row);
    const current = rows.get(id);
    if (current !== undefined && Object.keys(row).every((field) => Object.is(current[field as keyof T], row[field as keyof T]))) continue;
    rows.set(id, row);
    changed = true;
  }
  return changed ? [...rows.values()].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 1_000) : previous;
}

function ms(timestamp: number): number {
  return timestamp < 10_000_000_000 ? timestamp * 1_000 : timestamp;
}
