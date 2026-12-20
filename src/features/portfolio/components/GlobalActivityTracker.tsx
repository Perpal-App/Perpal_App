import { useFocusEffect } from 'expo-router';
import { startTransition, useCallback, useDeferredValue, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FlatList, StyleSheet, Text, View, type ListRenderItem } from 'react-native';
import Animated, { Easing, useReducedMotion, withDelay, withTiming } from 'react-native-reanimated';

import { EmptyHistoryMark } from '@/assets/svg/EmptyHistoryMark';
import { Button } from '@/components/ui/Button';
import { isArenaNotification } from '@/features/portfolio/components/activityArenaItems';
import { useArenaHistory } from '@/features/portfolio/hooks/useArenaHistory';
import { EmptyResult } from '@/components/feedback/EmptyResult';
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
  ActivityDayHeaderSkeleton,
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
import {
  readInAppNotifications,
  subscribeInAppNotifications,
} from '@/storage/inAppNotifications';
import { colors, interfaceType, layout, motion, spacing } from '@/theme/tokens';

const NO_ACTIVITY: readonly ActivityItem[] = [];
const KEEP_VISIBLE = { minIndexForVisible: 1, autoscrollToTopThreshold: 24 };

/**
 * The account's history: trades from the venue, sends, receives, swaps and deposits from the wallet, and
 * events from this device. The trading account's own plumbing (moving USDC into it for a trade, the
 * automatic return to the wallet, balance and funding updates) is left out by `mergeActivity`.
 *
 * Recent activity can paint while the rest arrives. Offscreen rows don't mount their SVGs during navigation.
 */
export function GlobalActivityTracker({
  account,
  apiOrigin,
  header,
  initialFilter = 'all',
  onOpenItem,
  phoenixProgramId,
  mainAccount,
  previousWallet,
  rowsReady,
  rpcUrl,
  signer,
  usdcMint,
  usdtMint,
  window,
}: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly header: ReactNode;
  readonly initialFilter?: ActivityFilter;
  readonly onOpenItem: (item: ActivityItem) => void;
  readonly phoenixProgramId: string;
  readonly mainAccount: string | null;
  readonly previousWallet: string;
  /** False while the screen is still being pushed: placeholders hold the rows' place until it lands. */
  readonly rowsReady: boolean;
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
  readonly window?: { readonly from: number; readonly to: number };
}) {
  const remote = usePhoenixActivity(apiOrigin, account);
  const wallet = useSolanaWalletActivity({
    keepFresh: true,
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
  const arenaOwner = account === mainAccount ? mainAccount : null;
  const latestMatch = local.find(item =>
    (item.status === 'confirmed' || item.status === 'settled') && isArenaNotification(item));
  const arena = useArenaHistory(rowsReady ? arenaOwner : null, latestMatch?.createdAtMs);
  const receipts = arenaOwner ? arena.receipts : null;
  const [filter, setFilter] = useState<ActivityFilter>(initialFilter);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [prepared, setPrepared] = useState<{ readonly account: string; readonly items: readonly ActivityItem[] } | null>(null);
  const remoteReady = remote.status === 'ready';
  const walletReady = wallet.status === 'ready';
  // Merged at once, as a transition: what is cached shows on the first frames instead of waiting for an
  // idle slot (which a busy history load kept pushing back), and typing or scrolling still wins over it.
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    // A confirmed local event or a venue row can render before independent wallet history loads.
    const walletAnswered = wallet.data.length > 0 || wallet.status !== 'loading';
    if (receipts?.length || walletAnswered || remote.data !== null || local.some(({ status }) => status === 'confirmed' || status === 'settled')) {
      const startedAt = performance.now();
      const items = mergeActivity(remote.data, local, wallet.data, {
        nowMs: Date.now(),
        remoteReady,
        walletReady,
      }, receipts);
      const durationMs = performance.now() - startedAt;
      if (__DEV__ && durationMs >= 16) {
        console.info('[Perpal History]', { durationMs: Math.round(durationMs), event: 'prepare_rows', rowCount: items.length });
      }
      startTransition(() => setPrepared((current) => controller.signal.aborted ? current : { account, items }));
    }
    return () => controller.abort();
  }, [account, local, receipts, remote.data, remoteReady, wallet.data, wallet.status, walletReady]));
  const current = prepared?.account === account ? prepared : null;
  const items = current?.items ?? NO_ACTIVITY;
  const visible = useMemo(() => {
    if (filter === 'all' && deferredQuery.trim() === '' && window === undefined) return items;
    const matches = activityQueryMatcher(deferredQuery);
    return items.filter((item) => (window === undefined || (item.createdAtMs >= window.from && item.createdAtMs < window.to)) &&
      (filter === 'all' || item.kind === filter) && matches(item));
  }, [deferredQuery, filter, items, window]);
  // Each row's day header worked out once per list, not per render: the row renderer no longer depends on
  // the list, so a refresh that changes one row does not hand every row a new renderer and redraw it.
  const rows = useMemo(() => {
    let lastDay: string | null = null;
    return visible.map((item): ActivityListRow => {
      const day = activityDayLabel(item.createdAtMs);
      const header = day === lastDay ? null : day;
      lastDay = day;
      return { header, item };
    });
  }, [visible]);
  // The first screenful rises in one row after another, as the profile's sections do, once: a row that
  // has risen never rises again (on a refresh, a filter, or scrolling back to it), so the list only
  // animates the first time it lands. No lead-in: the rows take over from the skeleton at once, the first
  // with no delay, so nothing blanks between them. A ref, so the renderer stays the same function.
  const risen = useRef(new Set<string>());
  const reduceMotion = useReducedMotion();
  const renderItem = useCallback<ListRenderItem<ActivityListRow>>(({ index, item: row }) => {
    const entry = (
      <>
        {row.header === null ? null : <ActivityDayHeader label={row.header} />}
        <ActivityRow item={row.item} onPress={onOpenItem} />
      </>
    );
    const rises = !reduceMotion && index < RISE_ROWS && !risen.current.has(row.item.id);
    risen.current.add(row.item.id);
    return rises ? (
      <Animated.View entering={rowRise(index * ROW_STAGGER_MS)} style={styles.entry}>{entry}</Animated.View>
    ) : <View style={styles.entry}>{entry}</View>;
  }, [onOpenItem, reduceMotion]);

  const showArena = !!arenaOwner && (filter === 'arena' ||
    (filter === 'all' && (!!latestMatch || arena.receipts.length > 0)));
  const unavailable = filter === 'arena' ? arena.incomplete : remote.status === 'error' || wallet.status === 'error'
    || remote.status === 'stale' || wallet.status === 'stale';
  const loading = !rowsReady || current === null || (filter === 'arena' ? arena.loading :
    (showArena && arena.loading) || (!unavailable && (remote.status === 'loading' || wallet.status === 'loading')));
  const narrowed = filter !== 'all' || deferredQuery.trim().length > 0;
  // The header, search and filters arrive with the screen itself: the push's zoom carries them in on the
  // UI thread from the first frame. A rise of their own started from a React effect, which waited on the
  // screen's first render and held them hidden for a beat before moving: the stall at the top.
  const listHeader = (
    <View style={styles.listHeader}>
      {header}
      <ActivityFilters
        filter={filter}
        onFilterChange={setFilter}
        onQueryChange={setQuery}
        query={query}
      />
      {showArena && arena.incomplete ? (
        <Text accessibilityRole="alert" selectable style={styles.error}>
          Some Arena transactions couldn't load.
        </Text>
      ) : null}
      {filter !== 'arena' && remote.data?.truncated ? (
        <Text accessibilityRole="alert" selectable style={styles.error}>
          Showing the latest available provider history.
        </Text>
      ) : null}
    </View>
  );

  const empty = loading ? (
    <View accessibilityLabel="Loading activity" accessibilityRole="progressbar" style={styles.loading}>
      {/* The list's own shape: a day header, then rows whose title and amount widths vary as real ones do. */}
      <ActivityDayHeaderSkeleton />
      {SKELETON_ROWS.map((row, index) => (
        <ActivityRowSkeleton amountWidth={row.amount} key={index} titleWidth={row.title} />
      ))}
    </View>
  ) : filter === 'arena' && (arena.incomplete || arena.more) ? null : items.length === 0 ? <EmptyHistory unavailable={unavailable} /> : (
    <NoMatches
      filter={filter}
      onReset={() => {
        setFilter('all');
        setQuery('');
      }}
      partial={unavailable}
      query={deferredQuery.trim()}
    />
  );

  return (
    <FlatList
      bounces={false}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="never"
      data={rowsReady ? rows : NO_ROWS}
      initialNumToRender={8}
      keyboardShouldPersistTaps="handled"
      keyExtractor={activityKey}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={empty}
      ListFooterComponent={(
        <>
          {narrowed && visible.length > 0 ? (
            <Text accessibilityLiveRegion="polite" style={styles.count}>
              {filter === 'all'
                ? `${visible.length} of ${items.length} events`
                : `${activityFilterLabel(filter)} · ${visible.length} of ${items.length} events`}
            </Text>
          ) : null}
          {showArena && (arena.more || arena.incomplete) ? (
            <Button
              label={arena.incomplete ? 'Retry Arena history' : 'Load older Arena transactions'}
              loading={arena.loading}
              onPress={arena.loadMore}
              variant="secondary"
            />
          ) : null}
        </>
      )}
      {...(narrowed ? {} : { maintainVisibleContentPosition: KEEP_VISIBLE })}
      maxToRenderPerBatch={6}
      renderItem={renderItem}
      showsVerticalScrollIndicator={false}
      style={styles.section}
      windowSize={7}
    />
  );
}

/** How many rows of the first screenful rise in, and how far apart. */
const RISE_ROWS = 8;
const ROW_STAGGER_MS = 45;

/**
 * A row rising into place: a layout entering animation, so it starts natively on the frame the row
 * mounts, with no React effect to wait for (an effect-started rise held each row hidden for a beat
 * while the list's first render finished). Transform and opacity only, `motion.rise`'s travel and length.
 */
function rowRise(delayMs: number) {
  return () => {
    'worklet';
    const timing = { duration: motion.rise.duration, easing: Easing.out(Easing.cubic) };
    return {
      initialValues: { opacity: 0, transform: [{ translateY: motion.rise.offsetY }] },
      animations: {
        opacity: withDelay(delayMs, withTiming(1, timing)),
        transform: [{ translateY: withDelay(delayMs, withTiming(0, timing)) }],
      },
    };
  };
}
const SKELETON_ROWS = [
  { title: '42%', amount: 92 },
  { title: '56%', amount: 76 },
  { title: '38%', amount: 88 },
  { title: '50%', amount: 70 },
  { title: '44%', amount: 84 },
  { title: '34%', amount: 96 },
] as const;

type ActivityListRow = { readonly header: string | null; readonly item: ActivityItem };
const NO_ROWS: readonly ActivityListRow[] = [];

function activityKey(row: ActivityListRow): string {
  return row.item.id;
}

/** What a filter says when it holds nothing yet, in words that read as a sentence. */
const NOTHING_YET: Readonly<Record<ActivityFilter, string>> = {
  all: 'No activity yet',
  arena: 'No Arena transactions yet',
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
  partial,
  query,
}: {
  readonly filter: ActivityFilter;
  readonly onReset: () => void;
  readonly partial: boolean;
  readonly query: string;
}) {
  return (
    <EmptyResult
      action={{ label: 'Show all activity', onPress: onReset }}
      icon={query.length > 0 ? 'grid' : activityFilterIcon(filter)}
      title={partial ? 'No matches in loaded history' : query.length > 0 ? `No results for “${query}”` : NOTHING_YET[filter]}
    />
  );
}

/**
 * The history before anything has happened.
 *
 * The illustration is hidden from assistive tech — it carries nothing the heading beneath it does not
 * already state, so announcing it would only add noise.
 */
function EmptyHistory({ unavailable }: { readonly unavailable: boolean }) {
  return (
    <View style={styles.empty}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        <EmptyHistoryMark />
      </View>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.emptyTitle}>
        {unavailable ? 'History temporarily unavailable' : 'No activity yet'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { flex: 1, width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  content: {
    flexGrow: 1,
    paddingHorizontal: layout.screenPaddingDense,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  listHeader: { gap: spacing.md, paddingBottom: spacing.sm },
  entry: { gap: spacing.xs, marginBottom: spacing.xs },
  loading: { gap: spacing.xs },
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
  emptyTitle: { ...interfaceType.headline, marginTop: spacing.xs, color: colors.textPrimary, textAlign: 'center' },
});
