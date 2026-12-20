import type { PositionSummary } from '@ellipsis-labs/rise';

import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import type {
  PhoenixActivity,
  PhoenixBalanceActivity,
  PhoenixOrderActivity,
  PhoenixTradeActivity,
} from '@/integrations/perps/phoenix/phoenixActivity';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import { arenaRows, isArenaNotification, type ArenaHistory } from './activityArenaItems';
import { hashFact, isTradingAccountTransfer, walletItem, withTransaction } from '@/features/portfolio/components/activityWalletItems';
import { validTransactionHash, type TransactionNetwork } from '@/integrations/solana/transactionExplorer';
import type { SolanaWalletActivity } from '@/integrations/solana/solanaWalletActivity';
import { isPerpsPlumbing, NOTIFICATION_PENDING_LIMIT_MS, type InAppNotification } from '@/storage/inAppNotifications';
import { friendlyNotificationMessage } from '@/storage/notificationText';
import { privateIdentifier } from '@/storage/privateIdentifier';

/**
 * What a row in the history can be.
 *
 * Provider trades, wallet swaps/transfers, and directional fund movements remain distinct so the
 * filter never claims an on-chain send is a deposit or a swap is a trade fill.
 */
export type ActivityKind = 'arena' | 'funding' | 'swap' | 'trade' | 'transfer' | 'withdrawal';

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
  readonly arenaResult?: 'win' | 'loss' | 'refund';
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
  readonly network?: TransactionNetwork;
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
const PENDING_LIMIT_MS = NOTIFICATION_PENDING_LIMIT_MS;
const IN_FLIGHT: ReadonlySet<InAppNotification['status']> = new Set(['accepted', 'submitted']);

/**
 * The venue's history and this device's own log, as one list newest first.
 *
 * Local events are included because a transfer confirmed on the device is
 * real before the venue reports it, and dropping it until the next poll would show a reader nothing
 * for an action they just completed. Ties break on id so the order is stable across polls rather
 * than reshuffling equal timestamps on every refresh.
 */
/** How close in time a wallet perps transaction and a venue order or fill must be to be the same trade. */
const VENUE_MATCH_MS = 20_000;

export function mergeActivity(
  remote: PhoenixActivity | null,
  local: readonly InAppNotification[],
  walletActivity: readonly SolanaWalletActivity[] = [],
  coverage: ActivityCoverage | null = null,
  arena: ArenaHistory = [],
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
  // The trading account's plumbing (USDC into it for a trade, the automatic return, balance and funding
  // updates) is left out everywhere: the trade it serves is the event. Its chain keys still dedupe below.
  const portfolioLocal = local.filter((item) => item.kind !== 'price-alert' && !isArenaNotification(item) &&
    isPortfolioActivity(item) && !isPerpsPlumbing(item));
  // Only the wallet rows that are shown stand in for a local event. A trade's transaction that also moved
  // collateral into the trading account is a hidden wallet row, so it must not hide the trade's own note.
  // A perps transaction on the main wallet is a trade, never a send: it shows as one only when nothing
  // richer already stands for it (the trade's own note on this device, or the venue's order or fill at
  // the same moment), and a return of funds from the venue is plumbing.
  const localTradeKeys = new Set(local.filter((item) => item.kind === 'trade').flatMap((item) => item.correlationKeys));
  const venueTimes = [
    ...(remote?.trades.map((trade) => trade.createdAtMs) ?? []),
    ...(remote?.orders.map((order) => order.createdAtMs) ?? []),
  ];
  const coveredByVenue = (atMs: number) => venueTimes.some((time) => Math.abs(time - atMs) <= VENUE_MATCH_MS);
  const shownWallet = walletActivity.filter((item) => {
    if (isTradingAccountTransfer(item)) return false;
    if (item.action.type !== 'perps') return true;
    if (item.action.usdc?.direction === 'in') return false;
    return !localTradeKeys.has(item.correlationKey) && !coveredByVenue(item.createdAtMs);
  });
  const walletKeys = new Set(shownWallet.map((item) => item.correlationKey));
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
    ...shownWallet.map(walletItem),
    ...arenaRows(arena),
    ...portfolioLocal
      .filter((item) => !item.correlationKeys.some((key) => (
        authoritative.has(key) || walletKeys.has(key)
      )))
      // While the chain read is still paging in, a local event older than what it has reached yet is
      // about to be replaced by its chain row; showing it in between is a row that changes under the
      // reader. Held back until the read has finished or reached it.
      .filter((item) => !(isChainBacked(item) && IN_FLIGHT.has(item.status) && coverage !== null &&
        !coverage.walletReady && !walletReaches(item.createdAtMs)))
      .map((item) => withTransaction(localItem(item, didNotLand(item)), item.correlationKeys, walletActivity)),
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
    if (trade.transactionKey !== undefined) keys.add(trade.transactionKey);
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

/** Perps rows independently recorded on this device or verified on Solana. */
export function fallbackTradeHistory(
  remote: PhoenixActivity | null,
  local: readonly InAppNotification[],
  wallet: readonly SolanaWalletActivity[],
): readonly ActivityItem[] {
  const authoritative = authoritativeCorrelationKeys(remote);
  const recorded = local.filter((item) => item.kind === 'trade' &&
    item.status !== 'info' && !IN_FLIGHT.has(item.status) &&
    !item.correlationKeys.some((key) => authoritative.has(key)));
  const known = new Set(recorded.flatMap((item) => item.correlationKeys));
  return [
    ...recorded.map((item) => withTransaction(localTradeItem(item, false), item.correlationKeys, wallet)),
    ...wallet.filter((item) => item.action.type === 'perps' && item.action.marketOrder === true &&
      !authoritative.has(item.correlationKey) && !known.has(item.correlationKey))
      .map((item) => ({ ...walletItem(item), title: 'Perps order confirmed', value: null })),
  ];
}

function correlationKey(
  namespace: 'phoenix-balance' | 'phoenix-order' | 'phoenix-trade',
  value: string,
): string {
  return `${namespace}:${privateIdentifier(namespace, value)}`;
}

/** A verified opening or completed close, using the venue’s quote currency. */
export function positionHistoryItem(position: PositionSummary, event: 'open' | 'close'): ActivityItem | null {
  if (position.side === 'unknown' || position.status === 'unknown') return null;
  const closed = event === 'close';
  if (closed && position.status !== 'closed') return null;
  const time = closed ? position.closedAt : position.openedAt;
  const createdAtMs = time === null ? NaN : Date.parse(time);
  if (!Number.isFinite(createdAtMs)) return null;

  const symbol = position.marketSymbol.replace(/-PERP$/u, '');
  const amount = closed ? position.exitSize : position.entrySize;
  const price = closed ? position.avgExitPrice : position.avgEntryPrice;
  const notional = position.complete ? positionNotional(amount, price) : null;
  const priceText = position.complete && price !== null && /^\d+(?:\.\d+)?$/u.test(price) ? usd(price) : null;
  const pnl = closed && position.complete && /^-?\d+(?:\.\d+)?$/u.test(position.netPnl)
    ? `${signedUsd(position.netPnl).replace('$', '')} USDC` : null;
  return {
    createdAtMs,
    detail: null,
    facts: [
      { label: 'Type', value: 'Perps position' },
      { label: 'Market', value: symbol },
      { label: 'Side', value: position.side === 'long' ? 'Long' : 'Short' },
      ...(notional === null ? [] : [{ label: closed ? 'Exit value' : 'Entry value', value: notional }]),
      ...(priceText === null ? [] : [{ label: closed ? 'Avg. exit price' : 'Avg. entry price', value: priceText }]),
      ...(pnl === null ? [] : [{ label: 'Net P&L', value: pnl }]),
    ],
    id: `position:${position.positionId}:${event}`,
    kind: 'trade',
    outcome: 'success',
    title: `${closed ? 'Closed' : 'Opened'} ${symbol} ${position.side}`,
    value: closed ? pnl : notional,
  };
}

function positionNotional(size: string, price: string | null): string | null {
  if (price === null || !/^\d{1,24}(?:\.\d{1,18})?$/u.test(size) ||
      !/^\d{1,24}(?:\.\d{1,18})?$/u.test(price)) return null;
  const value = parseAmount(size, 18).baseUnits * parseAmount(price, 18).baseUnits / 10n ** 30n;
  return `${trimDecimal(formatAmount(amountFromBaseUnits(value, 6)))} USDC`;
}

/** A venue fill as a wallet history row. */
export function tradeItem(trade: PhoenixTradeActivity): ActivityItem {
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
      { label: 'Type', value: 'Perps trade' },
      { label: 'Market', value: trade.symbol },
      { label: 'Side', value: `${opening ? 'Open' : 'Close'} ${direction}` },
      { label: 'Size', value: `${trimDecimal(trade.amount)} ${trade.symbol}` },
      { label: opening ? 'Entry price' : 'Exit price', value: usd(trade.price) },
      ...(opening ? [] : [{ label: 'PnL', value: signedUsd(trade.pnl) }]),
      { label: 'Fee', value: usd(trade.fee) },
      ...(trade.signature && validTransactionHash(trade.signature) ? [hashFact(trade.signature)] : []),
    ],
    id: `trade:${trade.historyId}`,
    kind: 'trade',
    outcome: trade.cause === 'normal' ? 'success' : 'info',
    title,
    // A close shows what it made or lost; an open, what it bought.
    value: opening ? `${trimDecimal(trade.amount)} ${trade.symbol}` : signedUsd(trade.pnl),
  };
}

/** A venue order as a wallet history row. */
export function orderItem(order: PhoenixOrderActivity): ActivityItem {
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
      { label: 'Type', value: 'Perps order' },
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
  if (item.kind === 'trade') return localTradeItem(item, failed);
  return {
    createdAtMs: item.createdAtMs,
    // Never a diagnostic: a failure reads as one plain reason (`friendlyNotificationMessage`).
    detail: failed ? 'Did not confirm on Solana. Nothing moved.' : friendlyNotificationMessage(item.message),
    facts: [{ label: 'Details', value: failed ? 'Did not confirm on Solana. Nothing moved.' : friendlyNotificationMessage(item.message) }],
    id: `local:${item.id}`,
    // A wallet notification on the history is a swap (the only wallet event tied to a Solana
    // transaction); filing it under funding is what showed every swap as "Deposited" until the chain
    // read replaced it.
    kind: item.kind === 'withdrawal' ? 'withdrawal' : item.kind === 'wallet' ? 'swap' : 'funding',
    outcome: failed ? 'error' : item.outcome,
    title: item.title,
    value: null,
  };
}

/**
 * A trade noted on this device: what kind of thing it is (a perps trade), its market, side, size and
 * price where the note carries them, and a one-line reason when it failed. Never the raw message.
 */
function localTradeItem(item: InAppNotification, failed: boolean): ActivityItem {
  const market = item.trade?.symbol ?? item.tokens?.[0] ?? null;
  const side = item.trade?.side;
  const action = item.trade?.action;
  const reason = failed ? 'Did not confirm on Solana. Nothing moved.' : friendlyNotificationMessage(item.message);
  const unsuccessful = failed || item.outcome === 'error';
  return {
    createdAtMs: item.createdAtMs,
    detail: unsuccessful ? reason : null,
    facts: [
      { label: 'Type', value: 'Perps trade' },
      ...(market === null ? [] : [{ label: 'Market', value: market }]),
      ...(side === undefined ? [] : [{
        label: 'Side',
        value: `${action === 'close' ? 'Close' : action === 'open' ? 'Open' : ''} ${side === 'long' ? 'long' : 'short'}`.trim(),
      }]),
      ...(item.amount === undefined ? [] : [{ label: 'Size', value: item.amount }]),
      ...(item.trade?.collateral === undefined ? [] : [{ label: 'Collateral', value: item.trade.collateral }]),
      ...(item.trade?.leverage === undefined ? [] : [{ label: 'Leverage', value: `${item.trade.leverage}×` }]),
      ...(item.trade?.price === undefined ? [] : [{
        label: action === 'close' ? 'Exit price' : action === 'open' ? 'Entry price' : 'Price',
        value: item.trade.price,
      }]),
      ...(unsuccessful ? [{ label: 'Reason', value: reason.replace(/\.$/u, '') }] : []),
    ],
    id: `local:${item.id}`,
    kind: 'trade',
    outcome: failed ? 'error' : item.outcome,
    title: item.title,
    // The margin it put up, or failing that its size, so the row always carries a figure.
    value: item.trade?.collateral ?? item.amount ?? null,
  };
}

function isChainBacked(item: InAppNotification): boolean {
  return item.correlationKeys.some((key) => key.startsWith('solana-transaction:'));
}

function isPortfolioActivity(item: InAppNotification): boolean {
  return item.kind !== 'wallet'
    || item.correlationKeys.some((key) => key.startsWith('solana-transaction:'));
}

/**
 * The balance feed is authoritative even when the detailed trade feed is empty or delayed.
 * Suppress a trade-shaped balance event only when a detailed fill exists at the exact provider
 * timestamp; otherwise keeping it is preferable to hiding confirmed account history.
 */
/**
 * A trading-account balance event is shown only when it is a trade's own (a liquidation, or a trade with no
 * detailed fill row). Deposits into it, withdrawals out of it, transfers and funding payments are plumbing.
 */
function shouldShowBalanceEvent(
  item: PhoenixBalanceActivity,
  detailedTradeTimes: ReadonlySet<number>,
): boolean {
  return isTradeBalanceEvent(item.eventType) && !detailedTradeTimes.has(item.createdAtMs);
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

