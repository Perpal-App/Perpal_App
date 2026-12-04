import type {
  PhoenixActivity,
  PhoenixBalanceActivity,
  PhoenixOrderActivity,
  PhoenixTradeActivity,
} from '@/integrations/perps/phoenix/phoenixActivity';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import { formatAmountWithCommas } from '@/domain/money/amount';
import type { SolanaWalletActivity } from '@/integrations/solana/solanaWalletActivity';
import type { WalletAssetAmount } from '@/integrations/solana/solanaWalletActivityParser';
import type { InAppNotification } from '@/storage/inAppNotifications';
import { privateIdentifier } from '@/storage/privateIdentifier';

/**
 * What a row in the history can be.
 *
 * Provider trades, wallet swaps/transfers, and directional fund movements remain distinct so the
 * filter never claims an on-chain send is a deposit or a swap is a trade fill.
 */
export type ActivityKind = 'funding' | 'swap' | 'trade' | 'transfer' | 'withdrawal';

export type ActivityItem = {
  readonly createdAtMs: number;
  /**
   * A second line, only when it says something the title and the amount do not.
   *
   * Null for almost every wallet movement, because those lines were ceremony: "Main wallet · Confirmed
   * on Solana · Sep 4, 4:12 PM" restated the wallet the reader had already filtered to, asserted a
   * confirmation that is the precondition for the row existing at all, and repeated the timestamp
   * that now sits under the amount. A trade keeps its line — size, price and fee are figures, not
   * ceremony, and there is nowhere else on the row for them — and so does a swap, for the leg it got
   * back.
   */
  readonly detail: string | null;
  readonly id: string;
  readonly kind: ActivityKind;
  readonly outcome: 'error' | 'info' | 'success';
  readonly title: string;
  readonly value: string | null;
};

/**
 * The venue's history and this device's own log, as one list newest first.
 *
 * Local events are included because a transfer confirmed on the device is
 * real before the venue reports it, and dropping it until the next poll would show a reader nothing
 * for an action they just completed. Ties break on id so the order is stable across polls rather
 * than reshuffling equal timestamps on every refresh.
 */
export function mergeActivity(
  remote: PhoenixActivity | null,
  local: readonly InAppNotification[],
  walletActivity: readonly SolanaWalletActivity[] = [],
): readonly ActivityItem[] {
  const authoritative = authoritativeCorrelationKeys(remote);
  const portfolioLocal = local.filter(isPortfolioActivity);
  const walletKeys = new Set(walletActivity.map((item) => item.correlationKey));
  const detailedTradeTimes = new Set(
    remote?.trades.map((trade) => trade.createdAtMs) ?? [],
  );
  const filledOrderIds = new Set(remote?.trades.map(phoenixOrderKey) ?? []);
  const items: ActivityItem[] = [
    ...(remote?.trades.map(tradeItem) ?? []),
    ...(remote?.orders
      .filter((order) => order.orderStatus !== 'filled' || !filledOrderIds.has(phoenixOrderKey(order)))
      .map(orderItem) ?? []),
    ...(remote?.balances
      .filter((item) => shouldShowBalanceEvent(item, detailedTradeTimes))
      .map(balanceItem) ?? []),
    ...walletActivity.map(walletItem),
    ...portfolioLocal
      .filter((item) => !item.correlationKeys.some((key) => (
        authoritative.has(key) || walletKeys.has(key)
      )))
      .map(localItem),
  ];

  return items.sort(
    (left, right) => right.createdAtMs - left.createdAtMs || left.id.localeCompare(right.id),
  );
}

function authoritativeCorrelationKeys(
  remote: PhoenixActivity | null,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const trade of remote?.trades ?? []) {
    keys.add(correlationKey('phoenix-trade', String(trade.historyId)));
    if (trade.orderId !== null) keys.add(correlationKey('phoenix-order', phoenixOrderKey(trade)));
    if (trade.clientOrderId !== null) {
      keys.add(correlationKey('phoenix-order', trade.clientOrderId));
    }
  }
  for (const order of remote?.orders ?? []) {
    keys.add(correlationKey('phoenix-order', phoenixOrderKey(order)));
    if (order.clientOrderId !== null) {
      keys.add(correlationKey('phoenix-order', order.clientOrderId));
    }
  }
  for (const balance of remote?.balances ?? []) {
    keys.add(correlationKey(
      'phoenix-balance',
      `${balance.createdAtMs}:${balance.eventType}:${balance.amount}:${balance.balance}`,
    ));
  }
  return keys;
}

function correlationKey(
  namespace: 'phoenix-balance' | 'phoenix-order' | 'phoenix-trade',
  value: string,
): string {
  return `${namespace}:${privateIdentifier(namespace, value)}`;
}

/**
 * Whether a row answers the search box.
 *
 * Title and detail only. The detail line already carries the market symbol, the size, the price and
 * the fee, so searching those two fields covers "SOL", "liquidat", "0.5" and a date fragment without
 * the screen having to index anything. A blank query matches everything.
 */
export function matchesActivityQuery(item: ActivityItem, query: string): boolean {
  const needle = query.trim().toLowerCase();

  if (needle.length === 0) return true;

  return item.title.toLowerCase().includes(needle)
    || item.detail?.toLowerCase().includes(needle) === true
    || item.value?.toLowerCase().includes(needle) === true;
}

function tradeItem(trade: PhoenixTradeActivity): ActivityItem {
  const direction = trade.side.endsWith('long') ? 'long' : 'short';
  const opening = trade.side.startsWith('open');
  const title = trade.cause === 'market_liquidation'
    ? `${trade.symbol} liquidated`
    : trade.cause === 'backstop_liquidation'
      ? `${trade.symbol} backstop liquidation`
      : trade.cause === 'settlement'
        ? `${trade.symbol} settled`
        : `${opening ? 'Opened' : 'Closed'} ${trade.symbol} ${direction}`;

  return {
    createdAtMs: trade.createdAtMs,
    detail: `${trimDecimal(trade.amount)} ${trade.symbol} at ${usd(trade.price)} · Fee ${usd(trade.fee)}`,
    id: `trade:${trade.historyId}`,
    kind: 'trade',
    outcome: trade.cause === 'normal' ? 'success' : 'info',
    title,
    value: opening ? null : signedUsd(trade.pnl),
  };
}

function orderItem(order: PhoenixOrderActivity): ActivityItem {
  const side = order.side === 'bid' ? 'Buy' : 'Sell';
  const status = words(order.orderStatus).toLowerCase();
  const price = nonZero(order.averageFilledPrice)
    ? `avg ${usd(order.averageFilledPrice)}`
    : nonZero(order.initialPrice) ? usd(order.initialPrice) : 'market price';
  const qualifiers = [
    `${words(order.orderType)} · ${trimDecimal(order.filledAmount)} / ${trimDecimal(order.amount)} ${order.symbol} · ${price}`,
    order.reduceOnly ? 'Reduce only' : null,
    order.reason === null ? null : words(order.reason),
  ].filter((value): value is string => value !== null);

  return {
    createdAtMs: order.updatedAtMs,
    detail: qualifiers.join(' · '),
    id: `order:${phoenixOrderKey(order)}:${order.updatedAtMs}`,
    kind: 'trade',
    outcome: order.orderStatus === 'rejected'
      ? 'error'
      : order.orderStatus === 'filled' ? 'success' : 'info',
    title: `${side} ${order.symbol} order ${status}`,
    value: null,
  };
}

function balanceItem(item: PhoenixBalanceActivity): ActivityItem {
  const kind = balanceKind(item);

  return {
    createdAtMs: item.createdAtMs,
    // The running balance after the event is the current balance restated once per row, and the
    // header at the top of the screen already owns that figure. The event's own amount is the value.
    detail: null,
    id: `balance:${item.createdAtMs}:${item.eventType}:${item.amount}:${item.balance}`,
    kind,
    outcome: isLiquidationEvent(item.eventType) ? 'info' : 'success',
    title: balanceTitle(item.eventType),
    value: signedUsd(item.amount),
  };
}

function localItem(item: InAppNotification): ActivityItem {
  return {
    createdAtMs: item.createdAtMs,
    detail: item.message,
    id: `local:${item.id}`,
    kind: item.kind === 'trade'
      ? 'trade'
      : item.kind === 'withdrawal' ? 'withdrawal' : 'funding',
    outcome: item.outcome,
    title: item.title,
    value: null,
  };
}

function isPortfolioActivity(item: InAppNotification): boolean {
  return item.kind !== 'wallet'
    || item.correlationKeys.some((key) => key.startsWith('solana-transaction:'));
}

function walletItem(item: SolanaWalletActivity): ActivityItem {
  const action = item.action;
  const shared = {
    createdAtMs: item.createdAtMs,
    id: `solana:${item.id}`,
    outcome: item.outcome,
  } as const;

  if (action.type === 'swap') {
    return {
      ...shared,
      // The pair in words, each asset once: the title names the exchange, the amount the leg that went,
      // this line the leg that came back. The row carries no marks, so nothing else can say it.
      detail: `Received ${assetAmount(action.received)}`,
      kind: 'swap',
      title: `Swapped ${action.spent.symbol} for ${action.received.symbol}`,
      // Unsigned: an exchange is neither a gain nor a loss, and the row's neutral tone says so.
      value: assetAmount(action.spent),
    };
  }

  if (action.type === 'transfer') {
    return {
      ...shared,
      detail: null,
      kind: 'transfer',
      // No symbol: the amount beside it already carries one, and spelling it out here is what made
      // "Moved SOL to main wallet" wrap onto a second line for no added information.
      title: `Moved to ${action.to} wallet`,
      value: assetAmount(action.amount),
    };
  }

  if (action.type === 'phoenix_deposit') {
    return {
      ...shared,
      detail: null,
      kind: 'funding',
      title: 'Deposited to Phoenix',
      value: `-${assetAmount(action.amount)}`,
    };
  }

  if (action.type === 'phoenix_withdrawal') {
    return {
      ...shared,
      detail: null,
      kind: 'withdrawal',
      title: 'Withdrew from Phoenix',
      value: `+${assetAmount(action.amount)}`,
    };
  }

  const receiving = action.type === 'receive';
  return {
    ...shared,
    detail: null,
    kind: receiving ? 'funding' : 'withdrawal',
    title: receiving ? 'Received' : 'Sent',
    value: `${receiving ? '+' : '-'}${assetAmount(action.amount)}`,
  };
}

function assetAmount(amount: WalletAssetAmount): string {
  return `${formatAmountWithCommas(amount)} ${amount.symbol}`;
}

/**
 * The balance feed is authoritative even when the detailed trade feed is empty or delayed.
 * Suppress a trade-shaped balance event only when a detailed fill exists at the exact provider
 * timestamp; otherwise keeping it is preferable to hiding confirmed account history.
 */
function shouldShowBalanceEvent(
  item: PhoenixBalanceActivity,
  detailedTradeTimes: ReadonlySet<number>,
): boolean {
  return !isTradeBalanceEvent(item.eventType) || !detailedTradeTimes.has(item.createdAtMs);
}

function balanceKind(item: PhoenixBalanceActivity): ActivityKind {
  if (isTradeBalanceEvent(item.eventType)) return 'trade';
  if (
    item.eventType === 'withdraw'
    || (item.eventType === 'subaccount_transfer' && item.amount.startsWith('-'))
  ) return 'withdrawal';
  return 'funding';
}

function isTradeBalanceEvent(eventType: string): boolean {
  return eventType === 'trade' || isLiquidationEvent(eventType);
}

function isLiquidationEvent(eventType: string): boolean {
  return eventType === 'market_liquidation'
    || eventType === 'backstop_liquidation'
    || eventType === 'adl_liquidation';
}

function balanceTitle(eventType: string): string {
  switch (eventType) {
    case 'deposit': return 'Trading funds deposited';
    case 'deposit_release': return 'Deposit available';
    case 'withdraw': return 'Trading funds withdrawn';
    case 'funding': return 'Funding payment';
    case 'trade': return 'Trade balance updated';
    case 'market_liquidation': return 'Position liquidated';
    case 'backstop_liquidation': return 'Backstop liquidation';
    case 'adl_liquidation': return 'ADL liquidation';
    case 'payout': return 'Account payout';
    case 'subaccount_transfer': return 'Balance transferred';
    default: return eventType.split('_').map(capitalize).join(' ');
  }
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

function words(value: string): string {
  return value.split('_').map(capitalize).join(' ');
}

function nonZero(value: string): boolean {
  return !/^-?0+(?:\.0+)?$/u.test(value);
}

function signedUsd(value: string): string {
  if (/^-?0+(?:\.0+)?$/u.test(value)) return '$0';
  return value.startsWith('-') ? `-${usd(value.slice(1))}` : `+${usd(value)}`;
}

function usd(value: string): string {
  return `$${trimDecimal(value)}`;
}

/** Groups the venue's decimal string and drops trailing zeros. The value is never recomputed. */
function trimDecimal(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const negative = whole.startsWith('-');
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const visibleFraction = fraction.replace(/0+$/u, '');
  const body = visibleFraction.length === 0 ? grouped : `${grouped}.${visibleFraction}`;
  return negative ? `-${body}` : body;
}
