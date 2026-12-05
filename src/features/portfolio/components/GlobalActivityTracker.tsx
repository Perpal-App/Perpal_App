import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { EmptyHistoryMark } from '@/assets/svg/EmptyHistoryMark';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { useSteadyFlag } from '@/components/feedback/useSteadyFlag';
import { PressableScale } from '@/components/ui/PressableScale';
import {
  ActivityFilters,
  activityFilterIcon,
  activityFilterLabel,
  type ActivityFilter,
} from '@/features/portfolio/components/ActivityFilters';
import { activityDayLabel } from '@/features/portfolio/components/activityFormat';
import {
  ActivityDayHeader,
  ActivityRow,
  ActivityRowSkeleton,
} from '@/features/portfolio/components/ActivityRow';
import {
  mergeActivity,
  type ActivityItem,
} from '@/features/portfolio/components/activityItems';
import { matchesActivityQuery } from '@/features/portfolio/components/activitySearch';
import { usePhoenixActivity } from '@/features/portfolio/hooks/usePhoenixActivity';
import { useSolanaWalletActivity } from '@/features/portfolio/hooks/useSolanaWalletActivity';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  readInAppNotifications,
  subscribeInAppNotifications,
} from '@/storage/inAppNotifications';
import { colors, interfaceType, radii, spacing } from '@/theme/tokens';

const VISIBLE_PAGE_SIZE = 20;
/** A stale feed is announced only after this long; the notice clears after this long healthy. */
const NOTICE_SHOW_MS = 15_000;
const NOTICE_HIDE_MS = 10_000;

/**
 * The account's history: trades from the venue, fund movements from the venue and from this device.
 *
 * Search and filters appear only once there is history to search. Handing a reader a filter strip
 * and an empty box above an empty list is three controls that can only produce the state they are
 * already looking at — so before the first event the section is just the illustration and a line
 * saying what will land here.
 *
 * Two distinct empty states, and the difference matters: nothing yet gets the drawing, because it is
 * a resting state and worth making pleasant, while nothing *matching* gets one line of text, because
 * the reader is mid-task and an illustration would be in the way of narrowing the query.
 */
export function GlobalActivityTracker({
  account,
  apiOrigin,
  generation,
  onOpenItem,
  phoenixProgramId,
  paused,
  mainAccount,
  previousWallet,
  rpcUrl,
  signer,
  usdcMint,
  usdtMint,
}: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly generation: number;
  /** Opens an event's details card; rows are tappable only when this is given. */
  readonly onOpenItem?: (item: ActivityItem) => void;
  readonly phoenixProgramId: string;
  /**
   * Stops wallet-history RPC while a funding sheet owns the user's attention.
   *
   * A history load can request details for eighty signatures through the same signed gateway a
   * withdrawal uses. History is non-critical and the transfer is not, so the sheet wins this resource.
   */
  readonly paused: boolean;
  readonly mainAccount: string | null;
  readonly previousWallet: string;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
}) {
  const remote = usePhoenixActivity(apiOrigin, account);
  const wallet = useSolanaWalletActivity({
    phoenixProgramId,
    tradingAddress: previousWallet,
    mainAddress: mainAccount,
    paused,
    rpcUrl,
    signer,
    usdcMint,
    usdtMint,
  });
  const local = useSyncExternalStore(
    subscribeInAppNotifications,
    readInAppNotifications,
    readInAppNotifications,
  );
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(VISIBLE_PAGE_SIZE);

  const items = useMemo(
    () => mergeActivity(remote.state.data, local, wallet.state.data, {
      nowMs: Date.now(),
      remoteReady: remote.state.status === 'ready',
      walletReady: wallet.state.status === 'ready',
    }),
    [local, remote.state.data, remote.state.status, wallet.state.data, wallet.state.status],
  );
  const remoteBalanceCount = remote.state.data?.balances.length ?? 0;
  const remoteOrderCount = remote.state.data?.orders.length ?? 0;
  const remoteTradeCount = remote.state.data?.trades.length ?? 0;
  useEffect(() => {
    if (!__DEV__) return;
    console.info('[Perpal portfolio activity]', JSON.stringify({
      balanceCount: remoteBalanceCount,
      event: 'render_state',
      generation,
      localCount: local.length,
      mergedCount: items.length,
      orderCount: remoteOrderCount,
      remoteStatus: remote.state.status,
      tradeCount: remoteTradeCount,
      walletCount: wallet.state.data.length,
      walletStatus: wallet.state.status,
    }));
  }, [
    generation,
    items.length,
    local.length,
    remoteBalanceCount,
    remoteOrderCount,
    remote.state.status,
    remoteTradeCount,
    wallet.state.data.length,
    wallet.state.status,
  ]);
  const visible = useMemo(
    () => items.filter((item) => (
      (filter === 'all' || item.kind === filter) && matchesActivityQuery(item, query)
    )),
    [filter, items, query],
  );
  const displayed = visible.slice(0, visibleLimit);

  const failed = remote.state.status === 'error' || wallet.state.status === 'error';
  const remoteUnavailable = failed
    || remote.state.status === 'stale'
    || wallet.state.status === 'stale';
  // The notice sits above the filters, so it must not blink with every rate-limited poll (each blink
  // pushed the whole screen down and back). A failure shows at once; a stale feed only once it has
  // stayed stale, and either clears only after the feeds have stayed healthy.
  const notice = useSteadyFlag(remoteUnavailable, {
    hideAfterMs: NOTICE_HIDE_MS,
    showAfterMs: failed ? 0 : NOTICE_SHOW_MS,
  });
  const loading = (
    remote.state.status === 'loading'
    || wallet.state.status === 'loading'
    || remoteUnavailable
  )
    && items.length === 0;
  const narrowed = filter !== 'all' || query.trim().length > 0;

  return (
    <View style={styles.section}>
      {/* Named by the segment above it, so no heading of its own; the row appears only to offer the
          retry when a source could not be read. */}
      {notice ? (
        <View style={styles.header}>
          <Text accessibilityLiveRegion="polite" style={styles.notice}>Activity may be out of date.</Text>
          <PressableScale
            accessibilityLabel="Retry activity"
            accessibilityRole="button"
            onPress={() => {
              remote.refresh();
              wallet.refresh();
            }}
            style={styles.retry}
          >
            <Text style={styles.retryText}>Retry</Text>
          </PressableScale>
        </View>
      ) : null}

      {/* Always mounted, including on an empty history. Gating them on there being something to
          search meant the controls appeared and disappeared as the first event landed, and a reader
          could not see what the section is capable of until it already had contents. */}
      <ActivityFilters
        filter={filter}
        onFilterChange={(next) => {
          setFilter(next);
          setVisibleLimit(VISIBLE_PAGE_SIZE);
        }}
        onQueryChange={(next) => {
          setQuery(next);
          setVisibleLimit(VISIBLE_PAGE_SIZE);
        }}
        query={query}
      />

      {remote.state.data?.truncated ? (
        <Text accessibilityRole="alert" selectable style={styles.error}>
          Showing the latest available provider history.
        </Text>
      ) : null}

      <View style={styles.list}>
        {loading ? (
          // Three of the row's own card, not three bare text bars on the page. The old placeholder
          // promised a list of lines and then delivered a list of cards, so the feed rebuilt itself
          // the moment it loaded.
          <View
            accessibilityLabel="Loading activity"
            accessibilityRole="progressbar"
            style={styles.loading}
          >
            <ActivityRowSkeleton />
            <ActivityRowSkeleton />
            <ActivityRowSkeleton />
          </View>
        ) : items.length === 0 ? (
          <EmptyHistory />
        ) : visible.length === 0 ? (
          <NoMatches
            filter={filter}
            onReset={() => {
              setFilter('all');
              setQuery('');
            }}
            query={query.trim()}
          />
        ) : (
          // Grouped by day, newest first: a header wherever the day changes.
          displayed.map((item, index) => {
            const day = activityDayLabel(item.createdAtMs);
            const previous = displayed[index - 1];
            const newDay = previous === undefined || activityDayLabel(previous.createdAtMs) !== day;
            return (
              <View key={item.id} style={styles.entry}>
                {newDay ? <ActivityDayHeader label={day} /> : null}
                <ActivityRow item={item} {...(onOpenItem === undefined ? {} : { onPress: onOpenItem })} />
              </View>
            );
          })
        )}
      </View>

      {displayed.length < visible.length ? (
        <PressableScale
          accessibilityLabel="Show older activity"
          accessibilityRole="button"
          onPress={() => setVisibleLimit((current) => current + VISIBLE_PAGE_SIZE)}
          style={styles.more}
        >
          <Text style={styles.moreText}>Show older</Text>
        </PressableScale>
      ) : null}

      {/* Says what the list is showing without making the reader count rows, and names the filter —
          which is the one thing lost by moving the options behind a button. Only once something is
          actually narrowing, so a full history carries no tally. */}
      {narrowed && visible.length > 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.count}>
          {filter === 'all'
            ? `${visible.length} of ${items.length} events`
            : `${activityFilterLabel(filter)} · ${visible.length} of ${items.length} events`}
        </Text>
      ) : null}
    </View>
  );
}

/** What a filter says when it holds nothing yet, in words that read as a sentence. */
const NOTHING_YET: Readonly<Record<ActivityFilter, string>> = {
  all: 'No activity yet',
  trade: 'No trades yet',
  funding: 'No deposits yet',
  withdrawal: 'Nothing sent yet',
  swap: 'No swaps yet',
  transfer: 'No transfers yet',
};

/** A filter or search that matches nothing: the shared centred empty state with one way out. */
function NoMatches({
  filter,
  onReset,
  query,
}: {
  readonly filter: ActivityFilter;
  readonly onReset: () => void;
  readonly query: string;
}) {
  return (
    <EmptyResult
      action={{ label: 'Show all activity', onPress: onReset }}
      icon={query.length > 0 ? 'grid' : activityFilterIcon(filter)}
      style={styles.noMatches}
      title={query.length > 0 ? `No results for “${query}”` : NOTHING_YET[filter]}
    />
  );
}

/**
 * The history before anything has happened.
 *
 * The illustration is hidden from assistive tech — it carries nothing the heading beneath it does not
 * already state, so announcing it would only add noise.
 */
function EmptyHistory() {
  return (
    <View style={styles.empty}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        <EmptyHistoryMark />
      </View>
      <Text accessibilityRole="header" style={styles.emptyTitle}>No activity yet</Text>
      <Text style={styles.emptyMessage}>
        Orders, trades, deposits, and withdrawals will appear here as they happen.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // No top rule. The screen separates its blocks with its own gap, and a hairline above every section
  // drew a line across a page that already has a card edge every few points.
  // Grows to the screen's height, so an empty result can centre in the space under the filters.
  section: { flexGrow: 1, gap: spacing.sm },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  notice: { ...interfaceType.caption, flex: 1, color: colors.textSecondary },
  retry: {
    minWidth: 52,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  retryText: { ...interfaceType.controlCompact, color: colors.accentSoft },
  // Clipped, and that is what makes the morph read as a shape rather than a slide: the rows are laid
  // out at their final size the instant a filter changes while the box is still travelling to meet
  // them, so the overflow would otherwise spill past it for the length of the spring.
  // No top rule any more. It existed to close the first row's open top edge when the rows were bands
  // in one container; each row now carries its own rim, so the rule was a line drawn above a card
  // that already had one. The gap is what separates them.
  // Pulled out 12 so the cards' content lands on the screen gutter, like the assets list.
  list: { flexGrow: 1, overflow: 'hidden', gap: spacing.xs, marginHorizontal: -spacing.sm },
  entry: { gap: spacing.xs },
  // The list's own rhythm, so the placeholder cards sit exactly where the real ones will.
  loading: { gap: spacing.xs },
  // Centred in the column; the list's −12 bleed is undone so the centre is the screen's.
  // The list's −12 bleed undone, so the empty state centres on the screen.
  noMatches: { marginHorizontal: spacing.sm },
  error: { ...interfaceType.caption, color: colors.negative },
  more: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceElevated,
  },
  moreText: { ...interfaceType.control, color: colors.textPrimary },
  count: { ...interfaceType.figureCaption, color: colors.textMuted },
  empty: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl * 2,
  },
  emptyTitle: { ...interfaceType.headline, marginTop: spacing.xs, color: colors.textPrimary },
  emptyMessage: {
    ...interfaceType.caption,
    maxWidth: 260,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
