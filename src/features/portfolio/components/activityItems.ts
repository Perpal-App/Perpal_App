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
  /** The exact figures behind the row, for its details card: market, size, price, fee, wallets. */
  readonly facts: readonly ActivityFact[];
  readonly id: string;
  readonly kind: ActivityKind;
  readonly outcome: 'error' | 'info' | 'success';
  readonly title: string;
  readonly value: string | null;
  /** A swap's two sides, by mint, so the row can show their logos beside the pair. */
  readonly pair?: { readonly from: string; readonly to: string };
};

export type ActivityFact = {
  readonly label: string;
  readonly value: string;
  /** The full value behind a shortened one (an address, a transaction hash): tapping copies it. */
  readonly copy?: string;
};

/**
 * What the merge may conclude about a local event still marked in flight.
 *
 * A Solana transaction can land only while its blockhash lives (about 150 slots, under two minutes),
 * and a landed one shows up in the wallet or venue feed, which then hides the local row. So a local
 * event still "submitted" well past that window, against a feed that loaded and reaches back to it,
 * did not land: it is shown as failed rather than pending forever.
 */
export type ActivityCoverage = {
  readonly nowMs: number;
  readonly remoteReady: boolean;
  readonly walletReady: boolean;
};

/** Well past a blockhash's life, so a slow confirmation is never called failed early. */
const PENDING_LIMIT_MS = 5 * 60_000;
const IN_FLIGHT: ReadonlySet<InAppNotification['status']> = new Set(['accepted', 'submitted']);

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
  coverage: ActivityCoverage | null = null,
): readonly ActivityItem[] {
  const authoritative = authoritativeCorrelationKeys(remote);
  const oldestWalletMs = walletActivity.reduce(
    (oldest, item) => Math.min(oldest, item.createdAtMs),
    Number.POSITIVE_INFINITY,
  );
  // The wallet feed reads the latest signatures only; an event older than its oldest row is out of reach.
  const walletReaches = (atMs: number) => walletActivity.length === 0 || atMs >= oldestWalletMs;
  const didNotLand = (item: InAppNotification): boolean => {
    if (coverage === null || !IN_FLIGHT.has(item.status)) return false;
    if (coverage.nowMs - item.createdAtMs < PENDING_LIMIT_MS) return false;
    return item.kind === 'trade'
      ? coverage.remoteReady
      : coverage.walletReady && walletReaches(item.createdAtMs);
  };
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
      // While the chain read is still paging in, a local event older than what it has reached yet is
      // about to be replaced by its chain row; showing it in between is a row that changes under the
      // reader. Held back until the read has finished or reached it.
      .filter((item) => !(isChainBacked(item) && coverage !== null && !coverage.walletReady && !walletReaches(item.createdAtMs)))
      .map((item) => localItem(item, didNotLand(item))),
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
    facts: [
      { label: 'Market', value: trade.symbol },
      { label: 'Side', value: `${opening ? 'Open' : 'Close'} ${direction}` },
      { label: 'Size', value: `${trimDecimal(trade.amount)} ${trade.symbol}` },
      { label: 'Price', value: usd(trade.price) },
      { label: 'Fee', value: usd(trade.fee) },
    ],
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
    facts: [
      { label: 'Market', value: order.symbol },
      { label: 'Side', value: side },
      { label: 'Order', value: words(order.orderType) },
      { label: 'Filled', value: `${trimDecimal(order.filledAmount)} / ${trimDecimal(order.amount)} ${order.symbol}` },
      { label: 'Price', value: price.replace(/^avg /u, '') },
      ...(order.reduceOnly ? [{ label: 'Reduce only', value: 'Yes' }] : []),
      ...(order.reason === null ? [] : [{ label: 'Reason', value: words(order.reason) }]),
    ],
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
    facts: [
      { label: 'Account', value: 'Trading account' },
      { label: 'Balance after', value: usd(item.balance) },
    ],
    id: `balance:${item.createdAtMs}:${item.eventType}:${item.amount}:${item.balance}`,
    kind,
    outcome: isLiquidationEvent(item.eventType) ? 'info' : 'success',
    title: balanceTitle(item.eventType),
    value: signedUsd(item.amount),
  };
}

function localItem(item: InAppNotification, failed: boolean): ActivityItem {
  return {
    createdAtMs: item.createdAtMs,
    detail: failed ? 'Did not confirm on Solana. Nothing moved.' : item.message,
    facts: [{ label: 'Details', value: failed ? 'Did not confirm on Solana. Nothing moved.' : item.message }],
    id: `local:${item.id}`,
    // A wallet notification on the history is a swap (the only wallet event tied to a Solana
    // transaction); filing it under funding is what showed every swap as "Deposited" until the chain
    // read replaced it.
    kind: item.kind === 'trade' ? 'trade'
      : item.kind === 'withdrawal' ? 'withdrawal'
        : item.kind === 'wallet' ? 'swap' : 'funding',
    outcome: failed ? 'error' : item.outcome,
    title: item.title,
    value: null,
  };
}

function isChainBacked(item: InAppNotification): boolean {
  return item.correlationKeys.some((key) => key.startsWith('solana-transaction:'));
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
      detail: `Received ${assetAmount(action.received)}`,
      facts: [
        { label: 'Paid', value: assetAmount(action.spent) },
        { label: 'Received', value: assetAmount(action.received) },
        hashFact(item.signature),
      ],
      kind: 'swap',
      // The pair alone, with the two tokens' logos beside it on the row: no verb, the arrow says it.
      pair: { from: action.spent.mint, to: action.received.mint },
      title: `${action.spent.symbol} → ${action.received.symbol}`,
      // Unsigned: an exchange is neither a gain nor a loss, and the row's neutral tone says so.
      value: assetAmount(action.spent),
    };
  }

  if (action.type === 'transfer') {
    return {
      ...shared,
      detail: null,
      facts: [
        addressFact('From', action.fromAddress),
        addressFact('To', action.toAddress),
        hashFact(item.signature),
      ],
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
      facts: [{ label: 'To', value: 'Phoenix trading account' }, hashFact(item.signature)],
      kind: 'funding',
      title: 'Deposited to Phoenix',
      value: `-${assetAmount(action.amount)}`,
    };
  }

  if (action.type === 'phoenix_withdrawal') {
    return {
      ...shared,
      detail: null,
      facts: [{ label: 'From', value: 'Phoenix trading account' }, hashFact(item.signature)],
      kind: 'withdrawal',
      title: 'Withdrew from Phoenix',
      value: `+${assetAmount(action.amount)}`,
    };
  }

  const receiving = action.type === 'receive';
  return {
    ...shared,
    detail: null,
    facts: [
      ...(action.counterparty === null ? [] : [addressFact(receiving ? 'From' : 'To', action.counterparty)]),
      hashFact(item.signature),
    ],
    kind: receiving ? 'funding' : 'withdrawal',
    title: receiving ? 'Received' : 'Sent',
    value: `${receiving ? '+' : '-'}${assetAmount(action.amount)}`,
  };
}

/** A wallet address, shortened to its first and last six; tapping the row copies it whole. */
function addressFact(label: 'From' | 'To', address: string): ActivityFact {
  return { label, value: shortened(address), copy: address };
}

/** The transaction's signature, shortened the same way and copied whole. */
function hashFact(signature: string): ActivityFact {
  return { label: 'Transaction', value: shortened(signature), copy: signature };
}

function shortened(value: string): string {
  return value.length > 15 ? `${value.slice(0, 6)}…${value.slice(-6)}` : value;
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
  if (item.eventType === 'withdraw') return 'withdrawal';
  if (item.eventType === 'subaccount_transfer') return 'transfer';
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
