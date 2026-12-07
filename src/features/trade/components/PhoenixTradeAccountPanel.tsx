import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { useSteadyFlag } from '@/components/feedback/useSteadyFlag';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { Loader } from '@/components/feedback/Loader';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { FilterChips, type FilterChip } from '@/components/ui/FilterChips';
import { readAppConfig } from '@/config/appConfig';
import { formatAmountWithCommas, parseAmount } from '@/domain/money/amount';
import { fallbackTradeHistory, useSolanaWalletActivity, type ActivityItem } from '@/features/portfolio/public';
import {
  mergePhoenixActivity,
  type PhoenixActivity,
  type PhoenixOrderActivity,
  type PhoenixTradeActivity,
} from '@/integrations/perps/phoenix/phoenixActivity';
import {
  readPhoenixActivitySnapshot,
  subscribePhoenixActivitySnapshot,
  type PhoenixActivitySnapshot,
} from '@/integrations/perps/phoenix/phoenixActivityStore';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import type {
  PhoenixOpenOrder,
  PhoenixPortfolioSnapshot,
  PhoenixPosition,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { PositionCard } from '@/features/trade/components/PositionCard';
import { useLivePositions } from '@/features/trade/hooks/useLivePositions';
import { usePhoenixAccountSnapshot } from '@/features/trade/hooks/usePhoenixAccountSnapshot';
import { positionKey, type PositionCloser } from '@/features/trade/hooks/usePhoenixPositionClose';
import { readInAppNotifications, subscribeInAppNotifications } from '@/storage/inAppNotifications';
import { colors, interfaceType, motion, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

type AccountTab = 'positions' | 'orders' | 'history';
const EMPTY_ACTIVITY: PhoenixActivitySnapshot = {
  data: null,
  status: 'loading',
  updatedAtMs: 0,
};

/** The content's floor, so moving between tabs or states never collapses the page under the reader. */
const CONTENT_MIN_HEIGHT = 184;
const SWAP = FadeIn.duration(motion.valueFadeMs);

/**
 * The market screen reads positions, resting orders, and recent history from the shared account feeds.
 *
 * The app's gamified filter chips pick the view. Only open positions are cards; everything else
 * (history, an empty view, loading, a failed refresh) sits straight on the page. The area never shrinks below one floor, and it glides to a new height on the
 * card curve rather than jumping, so switching views or states never yanks the page. A stale snapshot
 * dims what it shows instead of adding a line above it.
 */
export function PhoenixTradeAccountPanel({
  apiOrigin,
  assetOrigin,
  closer,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  /** For the market catalog the positions are shown against. */
  readonly assetOrigin: string;
  /** The screen's close control, shared with the chart so one close at a time covers both. */
  readonly closer: PositionCloser;
  /** For the live prices the positions are valued at. */
  readonly wsOrigin: string;
}) {
  const session = useTradingSession();
  const config = readAppConfig();
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState<AccountTab>('positions');
  const account = session.status === 'ready' ? session.mainWalletAddress : null;
  const previousAccount = account !== null && session.address !== account ? session.address : null;
  const accountData = useTradeAccountData(apiOrigin, account);
  const previousPortfolio = usePhoenixAccountSnapshot(apiOrigin, previousAccount);
  const currentActivity = useTradeActivity(apiOrigin, account);
  const previousActivity = useTradeActivity(apiOrigin, previousAccount);
  const localActivity = useSyncExternalStore(subscribeInAppNotifications, readInAppNotifications, readInAppNotifications);
  const activity = useMemo(() => {
    const current = currentActivity.data;
    const previous = previousActivity.data;
    return current === null || previous === null ? current ?? previous : mergePhoenixActivity(previous, current);
  }, [currentActivity.data, previousActivity.data]);
  const historyUnavailable = currentActivity.data?.tradesComplete !== true ||
    (previousAccount !== null && previousActivity.data?.tradesComplete !== true);
  const readWalletHistory = tab === 'history' && config.ok && (historyUnavailable || !activity?.trades.length);
  const walletActivity = useSolanaWalletActivity({
    mainAddress: readWalletHistory ? account : null,
    tradingAddress: previousAccount ?? '',
    signer: session.signer,
    rpcUrl: config.ok ? config.value.api.rpcUrl : '',
    phoenixProgramId: config.ok ? config.value.perps.phoenixProgramId : '',
    usdcMint: config.ok ? config.value.perps.usdcMint : '',
    usdtMint: config.ok ? config.value.perps.usdtMint : '',
  });
  const history = useMemo(() => {
    return historyItems(activity, [
      ...(accountData.data?.orders ?? []),
      ...(previousPortfolio.data?.orders ?? []),
    ], fallbackTradeHistory(activity, localActivity, walletActivity.data));
  }, [accountData.data?.orders, activity, localActivity, previousPortfolio.data?.orders, walletActivity.data]);
  const historyLoading = currentActivity.status === 'loading' ||
    (previousAccount !== null && previousActivity.status === 'loading') ||
    (readWalletHistory && walletActivity.status === 'loading');
  const stale = useSteadyFlag(accountData.status === 'stale', { hideAfterMs: 10_000, showAfterMs: 15_000 });
  const portfolio = accountData.data;
  const dim = useSharedValue(1);
  useEffect(() => {
    dim.set(withTiming(stale ? 0.55 : 1, { duration: motion.chart.fadeInMs }));
  }, [dim, stale]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.get() }));
  const state = account === null ? 'preparing'
    : tab === 'history' ? (history.length === 0 && historyLoading ? 'loading' : 'ready')
      : accountData.status === 'loading' ? 'loading'
        : portfolio === null ? 'failed' : 'ready';
  // One key per thing shown, so a change of view fades the new content in rather than swapping it.
  const contentKey = state === 'ready' ? tab : state;

  return (
    <View style={styles.section}>
      {/* The app's gamified chips: a white pill each with its 3D mark, the chosen one popping into its
          icon's tonal key on a spring. Counts sit beside the labels once known. */}
      <FilterChips chips={accountChips(portfolio, history.length)} inset={0} onSelect={setTab} selected={tab} />
      <Animated.View
        accessibilityHint={stale ? 'Showing the last confirmed account snapshot' : undefined}
        {...(reduceMotion ? {} : { layout: CARD_RESIZE })}
        style={[styles.content, dimStyle]}
      >
        <Animated.View key={contentKey} {...(reduceMotion ? {} : { entering: SWAP })}>
          {state === 'preparing' || state === 'loading' ? (
            <View
              accessibilityLabel={state === 'preparing' ? 'Preparing trading wallet'
                : tab === 'history' ? 'Loading trade history' : 'Loading trading account'}
              accessible
              style={[styles.panel, styles.centred]}
            >
              <Loader />
            </View>
          ) : state === 'failed' ? (
            <View style={styles.panel}>
              <EmptyResult
                action={{ label: 'Try again', onPress: accountData.refresh }}
                icon="retry"
                style={styles.empty}
                title="Couldn’t load your account"
              />
            </View>
          ) : tab === 'positions' && portfolio !== null ? (
            <Positions
              apiOrigin={apiOrigin}
              assetOrigin={assetOrigin}
              closing={closer.closing}
              onClose={closer.close}
              positions={portfolio.positions}
              wsOrigin={wsOrigin}
            />
          ) : tab === 'orders' && portfolio !== null ? (
            <OpenOrders orders={portfolio.orders} />
          ) : (
            <TradeHistory history={history} unavailable={historyUnavailable} />
          )}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

/**
 * The account's open positions on the portfolio's own card, in its trade form: each fact in a box of its
 * own, and only what a decision about the position reads. Valued live here rather than in the panel, so a
 * price tick redraws the cards and not the tabs around them.
 */
function Positions({
  apiOrigin,
  assetOrigin,
  closing,
  onClose,
  positions,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  readonly assetOrigin: string;
  /** The position a close is under way for, by `positionKey`, which disables every Close until it ends. */
  readonly closing: string | null;
  readonly onClose: (position: PhoenixPosition) => void;
  readonly positions: readonly PhoenixPosition[];
  readonly wsOrigin: string;
}) {
  const live = useLivePositions({ apiOrigin, assetOrigin, positions, wsOrigin });
  if (positions.length === 0) {
    return (
      <View style={styles.panel}>
        <EmptyResult icon="bag" style={styles.empty} title="No open positions" />
      </View>
    );
  }
  return (
    <View style={styles.list}>
      {positions.map((position) => {
        const key = positionKey(position);
        return (
          <PositionCard
            key={key}
            {...live(position)}
            closeDisabled={closing !== null}
            closing={closing === key}
            onClose={() => onClose(position)}
            position={position}
          />
        );
      })}
    </View>
  );
}

function accountChips(portfolio: PhoenixPortfolioSnapshot | null, history: number): readonly FilterChip<AccountTab>[] {
  return [
    { id: 'positions', label: 'Positions', icon: 'bag', tone: 'green', count: portfolio?.positions.length || undefined },
    { id: 'orders', label: 'Open orders', icon: 'tag', tone: 'sky', count: portfolio?.orders.length || undefined },
    { id: 'history', label: 'History', icon: 'clock', tone: 'sky', count: history === 0 ? undefined : history },
  ];
}

function OpenOrders({ orders }: { readonly orders: readonly PhoenixOpenOrder[] }) {
  return (
    <View style={styles.panel}>
      {orders.length === 0 ? (
        <EmptyResult icon="tag" style={styles.empty} title="No open orders" />
      ) : orders.map((order, index) => (
        <View key={`${order.subaccountIndex}:${phoenixOrderKey(order)}:${order.side}`} style={[styles.historyRow, index > 0 && styles.divided]}>
          <View style={styles.historyText}>
            <Text style={styles.itemTitle}>{order.symbol} · {order.side === 'bid' ? 'Buy' : 'Sell'} {order.orderType.split('_').join(' ')}</Text>
            <Text selectable style={styles.detail}>
              {decimal(order.filledAmount)} / {decimal(order.initialAmount)} filled{order.reduceOnly ? ' · Reduce only' : ''}
            </Text>
          </View>
          <View style={styles.historyValue}>
            <Text selectable style={styles.detail}>${decimal(order.price)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

type HistoryItem =
  | { readonly kind: 'fill'; readonly time: number; readonly trade: PhoenixTradeActivity }
  | { readonly kind: 'order'; readonly time: number; readonly order: PhoenixOrderActivity }
  | { readonly kind: 'record'; readonly time: number; readonly record: ActivityItem };

/** The latest twelve fills and orders, newest first; an order that filled shows as its fill. */
function historyItems(
  activity: PhoenixActivity | null,
  active: readonly PhoenixOpenOrder[],
  fallback: readonly ActivityItem[],
): readonly HistoryItem[] {
  const fillOrderIds = new Set(activity?.trades.map(phoenixOrderKey) ?? []);
  const activeOrderIds = new Set(active.map(phoenixOrderKey));
  return [
    ...(activity?.trades.map((trade): HistoryItem => ({ kind: 'fill', time: trade.createdAtMs, trade })) ?? []),
    ...(activity?.orders
      .filter((order) => order.orderStatus !== 'open' &&
        (order.orderStatus !== 'partially_filled' || !activeOrderIds.has(phoenixOrderKey(order))) &&
        (order.orderStatus !== 'filled' || !fillOrderIds.has(phoenixOrderKey(order))))
      .map((order): HistoryItem => ({ kind: 'order', order, time: order.updatedAtMs })) ?? []),
    ...fallback.map((record): HistoryItem => ({ kind: 'record', record, time: record.createdAtMs })),
  ].sort((left, right) => right.time - left.time).slice(0, 12);
}

function TradeHistory({ history, unavailable }: { readonly history: readonly HistoryItem[]; readonly unavailable: boolean }) {
  return (
    <View style={styles.panel}>
      {history.length === 0 ? (
        <EmptyResult icon="clock" style={styles.empty} title={unavailable ? 'Trade history unavailable' : 'No trades yet'} />
      ) : history.map((item, index) => (
        <View
          key={item.kind === 'fill' ? `fill:${item.trade.historyId}`
            : item.kind === 'order' ? `order:${phoenixOrderKey(item.order)}` : item.record.id}
          style={index > 0 && styles.divided}
        >
          {item.kind === 'fill' ? <TradeRow trade={item.trade} />
            : item.kind === 'order' ? <OrderHistoryRow order={item.order} /> : <RecordedTradeRow record={item.record} />}
        </View>
      ))}
    </View>
  );
}

function RecordedTradeRow({ record }: { readonly record: ActivityItem }) {
  return (
    <View style={styles.historyRow}>
      <View style={styles.historyText}>
        <Text style={styles.itemTitle}>{record.title}</Text>
        {record.detail === null ? null : <Text style={styles.detail}>{record.detail}</Text>}
      </View>
      <View style={styles.historyValue}>
        {record.value === null ? null : <Text style={styles.detail}>{record.value}</Text>}
        <Text style={styles.detail}>{new Date(record.createdAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
      </View>
    </View>
  );
}

function TradeRow({ trade }: { readonly trade: PhoenixTradeActivity }) {
  const positive = !trade.pnl.startsWith('-');
  return (
    <View style={styles.historyRow}>
      <View style={styles.historyText}>
        <Text numberOfLines={1} style={styles.itemTitle}>{trade.symbol} · {sentence(trade.side.split('_').join(' '))}</Text>
        <Text selectable style={styles.detail}>{decimal(trade.amount)} at ${decimal(trade.price)} · Fee ${decimal(trade.fee)}</Text>
      </View>
      <View style={styles.historyValue}>
        <Text selectable style={positive ? styles.long : styles.short}>{positive ? '+' : ''}${decimal(trade.pnl)}</Text>
        <Text style={styles.detail}>{new Date(trade.createdAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
      </View>
    </View>
  );
}

function OrderHistoryRow({ order }: { readonly order: PhoenixOrderActivity }) {
  const price = !zero(order.averageFilledPrice)
    ? order.averageFilledPrice
    : !zero(order.initialPrice) ? order.initialPrice : null;
  const statusStyle = order.orderStatus === 'rejected'
    ? styles.short
    : order.orderStatus === 'filled' ? styles.long : styles.detail;
  return (
    <View style={styles.historyRow}>
      <View style={styles.historyText}>
        <Text numberOfLines={1} style={styles.itemTitle}>
          {order.symbol} · {order.side === 'bid' ? 'Buy' : 'Sell'} {order.orderType.split('_').join(' ')}
        </Text>
        <Text selectable style={styles.detail}>
          {decimal(order.filledAmount)} / {decimal(order.amount)} filled
          {price === null ? '' : ` at $${decimal(price)}`}
          {order.reduceOnly ? ' · Reduce only' : ''}
        </Text>
      </View>
      <View style={styles.historyValue}>
        <Text style={statusStyle}>{sentence(order.orderStatus.split('_').join(' '))}</Text>
        <Text style={styles.detail}>
          {new Date(order.updatedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Text>
      </View>
    </View>
  );
}

function useTradeActivity(apiOrigin: string, account: string | null) {
  const subscribeActivity = useCallback((listener: () => void) => (
    account === null ? () => undefined : subscribePhoenixActivitySnapshot(apiOrigin, account, listener)
  ), [account, apiOrigin]);
  const readActivity = useCallback(() => (
    account === null ? EMPTY_ACTIVITY : readPhoenixActivitySnapshot(apiOrigin, account)
  ), [account, apiOrigin]);
  return useSyncExternalStore(subscribeActivity, readActivity, readActivity);
}

function useTradeAccountData(apiOrigin: string, account: string | null) {
  const portfolio = usePhoenixAccountSnapshot(apiOrigin, account);

  // The root lifecycle monitor owns polling/backfill. This panel only subscribes, eliminating a second
  // six-endpoint five-second loop while a market is open. Explicit Retry refreshes the account snapshot;
  // activity remains independently maintained by the root owner.
  const refresh = useCallback(() => {
    if (account === null) return;
    void refreshPhoenixPortfolioSnapshot({
      account,
      apiOrigin,
      forceNetwork: true,
    }).catch(() => undefined);
  }, [account, apiOrigin]);

  return { ...portfolio, refresh };
}

function decimal(value: string): string {
  try { return formatAmountWithCommas(parseAmount(value, 10)); } catch { return value; }
}

function sentence(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function zero(value: string): boolean {
  return /^-?0+(?:\.0+)?$/u.test(value);
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  // The floor the views share; positions grow it, nothing shrinks it below.
  content: { minHeight: CONTENT_MIN_HEIGHT },
  panel: { minHeight: CONTENT_MIN_HEIGHT },
  centred: { alignItems: 'center', justifyContent: 'center' },
  // The shared empty view, straight on the page, tightened to sit in the section.
  empty: { flexGrow: 1, paddingTop: spacing.lg, paddingBottom: spacing.lg, paddingHorizontal: spacing.md },
  list: { gap: spacing.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyRow: { minHeight: 64, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.sm },
  historyText: { flex: 1, minWidth: 0, gap: 2 },
  historyValue: { alignItems: 'flex-end', gap: 2 },
  // 16.8:1 on the page.
  itemTitle: { ...interfaceType.cardTitle, color: colors.textPrimary },
  // The outcome in the price inks (4.9:1 / 5.8:1), tabular.
  long: { ...interfaceType.figure, color: colors.positive },
  short: { ...interfaceType.figure, color: colors.negative },
  // 5.9:1 on the page.
  detail: { ...interfaceType.figureCaption, color: colors.textSecondary },
});
