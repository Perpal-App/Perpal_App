import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { OpenOrderCard, PendingOrderCard } from '@/features/trade/components/OpenOrderCard';
import Animated, { FadeIn, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { useSteadyFlag } from '@/components/feedback/useSteadyFlag';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { Loader } from '@/components/feedback/Loader';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { FilterChips, type FilterChip } from '@/components/ui/FilterChips';
import {
  ActivityDetailsDialog,
  ActivityRow,
  positionHistoryItem,
  type ActivityItem,
} from '@/features/portfolio/public';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import { PHOENIX_POSITION_HISTORY_LIMIT } from '@/integrations/perps/phoenix/phoenixPositionHistory';
import type {
  PhoenixOpenOrder,
  PhoenixPortfolioSnapshot,
  PhoenixPosition,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { PositionCard } from '@/features/trade/components/PositionCard';
import { useLivePositions } from '@/features/trade/hooks/useLivePositions';
import { usePhoenixAccountSnapshot } from '@/features/trade/hooks/usePhoenixAccountSnapshot';
import { usePhoenixPositionHistory } from '@/features/trade/hooks/usePhoenixPositionHistory';
import { positionKey, type PositionCloser } from '@/features/trade/hooks/usePhoenixPositionClose';
import { useAppActive } from '@/navigation/useAppActive';
import { readConfirmedPhoenixPositions, subscribeConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import {
  readInAppNotifications, subscribeInAppNotifications, type InAppNotification,
} from '@/storage/inAppNotifications';
import { motion, spacing } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp } from '@/theme/density';

type AccountTab = 'positions' | 'orders' | 'history';

/** The content's floor, so moving between tabs or states never collapses the page under the reader. */
const CONTENT_MIN_HEIGHT = dp(184);
const SWAP = FadeIn.duration(motion.valueFadeMs);

/**
 * Shows the account's positions, orders awaiting confirmation, resting orders, and recent position history.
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
  const active = useAppActive();
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState<AccountTab>('positions');
  const account = session.status === 'ready' ? session.mainWalletAddress : null;
  const previousAccount = account !== null && session.address !== account ? session.address : null;
  const accountData = useTradeAccountData(apiOrigin, account);
  const currentHistory = usePhoenixPositionHistory(apiOrigin, account, active);
  const previousHistory = usePhoenixPositionHistory(apiOrigin, previousAccount, active);
  const confirmedPositions = useSyncExternalStore(subscribeConfirmedPortfolioActivity,
    () => readConfirmedPhoenixPositions(account));
  const localActivity = useSyncExternalStore(subscribeInAppNotifications, readInAppNotifications, readInAppNotifications);
  const pending = useMemo(() => account === null ? [] : localActivity.filter((item) =>
    item.kind === 'trade' && item.status === 'submitted' &&
    item.correlationKeys.some((key) => key.startsWith('phoenix-order:')) &&
    (item.trade !== undefined || item.title === 'Order status pending' || item.title === 'Close status pending')
  ), [account, localActivity]);
  const history = useMemo(() => {
    const open = new Map<string, ActivityItem>();
    const closed = new Map<string, ActivityItem>();
    for (const position of [...(previousHistory?.positions ?? []), ...(currentHistory?.positions ?? [])]) {
      const opening = positionHistoryItem(position, 'open');
      if (opening !== null) open.set(opening.id, opening);
      const closing = positionHistoryItem(position, 'close');
      if (closing !== null) closed.set(closing.id, closing);
    }
    for (const event of confirmedPositions) {
      const symbol = event.symbol.replace(/-PERP$/u, '');
      const indexed = currentHistory?.positions?.some((position) =>
        position.marketSymbol.replace(/-PERP$/u, '') === symbol && position.side === event.side &&
        position.subaccountIndex === event.subaccountIndex &&
        (event.action === 'open' ? position.openKey : position.closeKey)?.slot === event.slot);
      if (indexed) continue;
      const id = `position-confirmed:${event.slot}:${event.subaccountIndex}:${symbol}:${event.side}:${event.action}`;
      const rows = event.action === 'open' ? open : closed;
      rows.set(id, {
        createdAtMs: event.observedAtMs,
        detail: null,
        facts: [{ label: 'Market', value: symbol }, { label: 'Side', value: event.side === 'long' ? 'Long' : 'Short' }],
        id,
        kind: 'trade',
        outcome: 'success',
        title: `${event.action === 'open' ? 'Opened' : 'Closed'} ${symbol} ${event.side}`,
        value: null,
      });
    }
    const newestFirst = (left: ActivityItem, right: ActivityItem) =>
      right.createdAtMs - left.createdAtMs || left.id.localeCompare(right.id);
    return [...open.values(), ...[...closed.values()].sort(newestFirst).slice(0, PHOENIX_POSITION_HISTORY_LIMIT)]
      .sort(newestFirst);
  }, [confirmedPositions, currentHistory?.positions, previousHistory?.positions]);
  const historyLoading = currentHistory === null || (previousAccount !== null && previousHistory === null);
  const historyUnavailable = currentHistory?.positions == null ||
    (previousAccount !== null && previousHistory?.positions == null);
  const stale = useSteadyFlag(accountData.status === 'stale', { hideAfterMs: 10_000, showAfterMs: 15_000 });
  const portfolio = accountData.data;
  const dim = useSharedValue(1);
  useEffect(() => {
    dim.set(withTiming(stale ? 0.55 : 1, { duration: motion.chart.fadeInMs }));
  }, [dim, stale]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.get() }));
  const state = account === null ? 'preparing'
    : tab === 'history' ? (history.length === 0 && historyLoading ? 'loading' : 'ready')
      : tab === 'orders' && pending.length > 0 ? 'ready'
        : accountData.status === 'loading' ? 'loading'
          : portfolio === null ? 'failed' : 'ready';
  // One key per thing shown, so a change of view fades the new content in rather than swapping it.
  const contentKey = state === 'ready' ? tab : state;

  return (
    <View style={styles.section}>
      {/* The app's gamified chips: a white pill each with its 3D mark, the chosen one popping into its
          icon's tonal key on a spring. Counts sit beside the labels once known. */}
      <FilterChips chips={accountChips(portfolio, pending.length, history.length)} inset={0} onSelect={setTab} selected={tab} />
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
              closer={closer}
              positions={portfolio.positions}
              wsOrigin={wsOrigin}
            />
          ) : tab === 'orders' ? (
            <OpenOrders orders={portfolio?.orders ?? []} pending={pending} />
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
  closer,
  positions,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  readonly assetOrigin: string;
  readonly closer: PositionCloser;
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
        const facts = live(position);
        const frozen = closer.frozen(position);
        return (
          <PositionCard
            key={positionKey(position)}
            {...(frozen?.facts ?? facts)}
            closeDisabled={closer.closing !== null}
            closing={frozen !== null}
            onClose={() => closer.close(position, facts)}
            position={frozen?.position ?? position}
          />
        );
      })}
    </View>
  );
}

function accountChips(portfolio: PhoenixPortfolioSnapshot | null, pending: number, history: number): readonly FilterChip<AccountTab>[] {
  return [
    { id: 'positions', label: 'Positions', icon: 'bag', tone: 'green', count: portfolio?.positions.length || undefined },
    { id: 'orders', label: 'Open orders', icon: 'tag', tone: 'sky', count: ((portfolio?.orders.length ?? 0) + pending) || undefined },
    { id: 'history', label: 'History', icon: 'clock', tone: 'sky', count: history === 0 ? undefined : history },
  ];
}

function OpenOrders({ orders, pending }: {
  readonly orders: readonly PhoenixOpenOrder[];
  readonly pending: readonly InAppNotification[];
}) {
  if (orders.length === 0 && pending.length === 0) {
    return (
      <View style={styles.panel}>
        <EmptyResult icon="tag" style={styles.empty} title="No open orders" />
      </View>
    );
  }
  // One card per order, as the positions are, those still confirming first.
  return (
    <View style={[styles.panel, styles.list]}>
      {pending.map((order) => <PendingOrderCard amount={order.amount} key={order.id} symbol={order.trade?.symbol ?? 'Order'} />)}
      {orders.map((order) => <OpenOrderCard key={`${order.subaccountIndex}:${phoenixOrderKey(order)}:${order.side}`} order={order} />)}
    </View>
  );
}

/** The wallet history row and details dialog, populated with Phoenix position summaries. */
function TradeHistory({ history, unavailable }: { readonly history: readonly ActivityItem[]; readonly unavailable: boolean }) {
  // The trade tapped and where, so its details grow out of the row and close back into it.
  const [opened, setOpened] = useState<{ readonly item: ActivityItem; readonly origin: { readonly x: number; readonly y: number } } | null>(null);
  const open = useCallback((item: ActivityItem, origin: { readonly x: number; readonly y: number }) => setOpened({ item, origin }), []);
  const detailItem = opened === null ? null : history.find(({ id }) => id === opened.item.id) ?? opened.item;
  return (
    <View style={styles.panel}>
      <ActivityDetailsDialog item={detailItem} onClose={() => setOpened(null)} origin={opened?.origin ?? null} />
      {history.length === 0 ? (
        <EmptyResult icon="clock" style={styles.empty} title={unavailable ? 'Trade history unavailable' : 'No trades yet'} />
      ) : (
        <View style={styles.rows}>
          {history.map((item) => <ActivityRow item={item} key={item.id} onPress={open} />)}
        </View>
      )}
    </View>
  );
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


const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  // The floor the views share; positions grow it, nothing shrinks it below.
  content: { minHeight: CONTENT_MIN_HEIGHT },
  panel: { minHeight: CONTENT_MIN_HEIGHT },
  centred: { alignItems: 'center', justifyContent: 'center' },
  // The shared empty view, straight on the page, tightened to sit in the section.
  empty: { flexGrow: 1, paddingTop: spacing.lg, paddingBottom: spacing.lg, paddingHorizontal: spacing.md },
  list: { gap: spacing.sm },
  // History rows apart, as on the History screen.
  rows: { gap: spacing.xs },
});
