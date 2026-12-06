import { useFocusEffect } from 'expo-router';
import { startTransition, useCallback, useDeferredValue, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FlatList, StyleSheet, Text, View, type ListRenderItem } from 'react-native';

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
import { activityQueryMatcher } from '@/features/portfolio/components/activitySearch';
import { usePhoenixActivity } from '@/features/portfolio/hooks/usePhoenixActivity';
import { useSolanaWalletActivity } from '@/features/portfolio/hooks/useSolanaWalletActivity';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { waitForWalletActivityIdle } from '@/integrations/solana/solanaWalletActivity';
import {
  readInAppNotifications,
  subscribeInAppNotifications,
} from '@/storage/inAppNotifications';
import { colors, interfaceType, layout, radii, spacing } from '@/theme/tokens';

const NO_ACTIVITY: readonly ActivityItem[] = [];
const KEEP_VISIBLE = { minIndexForVisible: 1, autoscrollToTopThreshold: 24 };
/** A stale feed is announced only after this long; the notice clears after this long healthy. */
const NOTICE_SHOW_MS = 15_000;
const NOTICE_HIDE_MS = 10_000;

/**
 * The account's history: trades from the venue, fund movements from the venue and from this device.
 *
 * Recent activity can paint while the rest arrives. Offscreen rows don't mount their SVGs during navigation.
 */
export function GlobalActivityTracker({
  account,
  apiOrigin,
  header,
  onOpenItem,
  phoenixProgramId,
  mainAccount,
  previousWallet,
  rpcUrl,
  signer,
  usdcMint,
  usdtMint,
}: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly header: ReactNode;
  readonly onOpenItem: (item: ActivityItem) => void;
  readonly phoenixProgramId: string;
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
  const deferredQuery = useDeferredValue(query);
  const [prepared, setPrepared] = useState<{ readonly account: string; readonly items: readonly ActivityItem[] } | null>(null);
  const remoteReady = remote.state.status === 'ready';
  const walletReady = wallet.state.status === 'ready';
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void waitForWalletActivityIdle(controller.signal).then(() => {
      if (controller.signal.aborted) return;
      const startedAt = performance.now();
      const items = mergeActivity(remote.state.data, local, wallet.state.data, {
        nowMs: Date.now(),
        remoteReady,
        walletReady,
      });
      const durationMs = performance.now() - startedAt;
      if (__DEV__ && durationMs >= 16) {
        console.info('[Perpal History]', { durationMs: Math.round(durationMs), event: 'prepare_rows', rowCount: items.length });
      }
      startTransition(() => setPrepared((current) => controller.signal.aborted ? current : { account, items }));
    });
    return () => controller.abort();
  }, [account, local, remote.state.data, remoteReady, wallet.state.data, walletReady]));
  const current = prepared?.account === account ? prepared : null;
  const items = current?.items ?? NO_ACTIVITY;
  const visible = useMemo(() => {
    if (filter === 'all' && deferredQuery.trim() === '') return items;
    const matches = activityQueryMatcher(deferredQuery);
    return items.filter((item) => (filter === 'all' || item.kind === filter) && matches(item));
  }, [deferredQuery, filter, items]);

  const renderItem = useCallback<ListRenderItem<ActivityItem>>(({ index, item }) => {
    const day = activityDayLabel(item.createdAtMs);
    const previous = visible[index - 1];
    return (
      <View style={styles.entry}>
        {previous === undefined || activityDayLabel(previous.createdAtMs) !== day ? <ActivityDayHeader label={day} /> : null}
        <ActivityRow item={item} onPress={onOpenItem} />
      </View>
    );
  }, [onOpenItem, visible]);

  const failed = remote.state.status === 'error' || wallet.state.status === 'error';
  const remoteUnavailable = failed
    || remote.state.status === 'stale'
    || wallet.state.status === 'stale';
  // The notice sits above the filters, so it must not blink with every rate-limited poll (each blink
  // pushed the whole screen down and back). A failure shows at once; a stale feed only once it has
  // stayed stale, and either clears only after the feeds have stayed healthy.
  const notice = useSteadyFlag(remoteUnavailable, {
    hideAfterMs: NOTICE_HIDE_MS,
    showAfterMs: failed || items.length === 0 ? 0 : NOTICE_SHOW_MS,
  });
  const loading = current === null || (!failed && (
    remote.state.status === 'loading' || wallet.state.status === 'loading'
  ));
  const narrowed = filter !== 'all' || deferredQuery.trim().length > 0;
  const listHeader = (
    <View style={styles.listHeader}>
      {header}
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
      <ActivityFilters
        filter={filter}
        onFilterChange={setFilter}
        onQueryChange={setQuery}
        query={query}
      />
      {remote.state.data?.truncated ? (
        <Text accessibilityRole="alert" selectable style={styles.error}>
          Showing the latest available provider history.
        </Text>
      ) : null}
    </View>
  );

  const empty = loading ? (
    <View accessibilityLabel="Loading activity" accessibilityRole="progressbar" style={styles.loading}>
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
      <ActivityRowSkeleton />
    </View>
  ) : items.length === 0 ? (remoteUnavailable ? null : <EmptyHistory />) : (
    <NoMatches
      filter={filter}
      onReset={() => {
        setFilter('all');
        setQuery('');
      }}
      query={deferredQuery.trim()}
    />
  );

  return (
    <FlatList
      bounces={false}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="never"
      data={visible}
      initialNumToRender={8}
      keyboardShouldPersistTaps="handled"
      keyExtractor={activityKey}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={empty}
      ListFooterComponent={narrowed && visible.length > 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.count}>
          {filter === 'all'
            ? `${visible.length} of ${items.length} events`
            : `${activityFilterLabel(filter)} · ${visible.length} of ${items.length} events`}
        </Text>
      ) : null}
      {...(narrowed ? {} : { maintainVisibleContentPosition: KEEP_VISIBLE })}
      maxToRenderPerBatch={6}
      renderItem={renderItem}
      showsVerticalScrollIndicator={false}
      style={styles.section}
      windowSize={7}
    />
  );
}

function activityKey(item: ActivityItem): string {
  return item.id;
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
  section: { flex: 1, width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  content: {
    flexGrow: 1,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  listHeader: { gap: spacing.md, paddingBottom: spacing.sm },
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
  entry: { gap: spacing.xs, marginBottom: spacing.xs, marginHorizontal: -spacing.sm },
  loading: { gap: spacing.xs, marginHorizontal: -spacing.sm },
  error: { ...interfaceType.caption, color: colors.negative },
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
