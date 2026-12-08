import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import {
  MarketTableRow,
  MarketTableSkeletonRow,
  type MarketTableEntry,
} from '@/features/trade/components/MarketTable';
import { MarketFilters, type MarketFilter } from '@/features/trade/components/MarketFilters';
import { usePhoenixMarkets } from '@/features/trade/hooks/usePhoenixMarkets';
import { formatPhoenixRatePercent } from '@/integrations/perps/phoenix/phoenixMarketData';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { showAppToast } from '@/storage/appToast';
import {
  readMarketBookmarks,
  subscribeMarketBookmarks,
  toggleMarketBookmark,
} from '@/storage/marketBookmarks';
import { usePageScrollHandler } from '@/navigation/tabs/pageScrollState';
import { colors, layout, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

export function TradeScreen() {
  const router = useRouter();
  const config = readAppConfig();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MarketFilter>('all');
  // The same favourites as Home's bookmarks: one list, saved on the device.
  const bookmarks = useSyncExternalStore(subscribeMarketBookmarks, readMarketBookmarks, readMarketBookmarks);
  const favorites = useMemo(() => new Set(bookmarks), [bookmarks]);
  const onScroll = usePageScrollHandler();
  const compact = useWindowDimensions().width < layout.compactWidth;
  // One edge for the whole screen: the title, the search, the filters and every card sit on the same
  // content gutter (about 4% of the width, 12–20), so the cards never run to the glass while the
  // controls above them sit far in.
  const gutter = useContentGutter();
  const phoenix = usePhoenixMarkets(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    config.ok ? config.value.perps.phoenixAssetOrigin : '',
    config.ok ? config.value.perps.phoenixWsOrigin : '',
  );
  const entries = useMemo<readonly MarketTableEntry[]>(
    () => {
      const rows = joinMarkets(
        phoenix.markets,
        phoenix.snapshots,
        query,
        (snapshot) => `Funding ${formatPhoenixRatePercent(snapshot.fundingRate)}`,
      );
      if (filter === 'favorites') return rows.filter((row) => favorites.has(row.market.venueRef));
      if (filter !== 'all') {
        // One side of the market, biggest move first.
        const sign = filter === 'gainers' ? 1 : -1;
        return rows
          .filter((row) => (moveOf(row) ?? 0) * sign > 0)
          .sort((left, right) => ((moveOf(right) ?? 0) - (moveOf(left) ?? 0)) * sign);
      }
      return rows.sort((left, right) => {
        const leftVolume = left.venue?.volume24h?.baseUnits ?? -1n;
        const rightVolume = right.venue?.volume24h?.baseUnits ?? -1n;
        return leftVolume === rightVolume ? 0 : leftVolume > rightVolume ? -1 : 1;
      });
    },
    [favorites, filter, phoenix.markets, phoenix.snapshots, query],
  );
  // Counts for the filter badges, over the whole venue rather than the search.
  const counts = useMemo<Partial<Record<MarketFilter, number>>>(() => {
    if (phoenix.snapshots.length === 0) return {};
    let up = 0;
    let down = 0;
    for (const snapshot of phoenix.snapshots) {
      if (snapshot.priceStale) continue;
      if (snapshot.change24hBps > 0) up += 1;
      else if (snapshot.change24hBps < 0) down += 1;
    }
    return { gainers: up, losers: down, favorites: favorites.size };
  }, [favorites.size, phoenix.snapshots]);
  const toggleFavorite = useCallback((venueRef: string, symbol: string) => {
    const adding = !readMarketBookmarks().includes(venueRef);
    toggleMarketBookmark(venueRef);
    void Haptics.selectionAsync();
    showAppToast({ outcome: 'success', message: adding ? `${symbol} added to favorites` : `${symbol} removed` });
  }, []);
  const venueStatus = phoenix.status;

  // Both stable, which is what lets `MarketTableRow`'s memo hold: a `renderItem` or an
  // `onPress` rebuilt inline would hand every row a new prop on every price message and
  // re-render the whole visible list for one market's tick.
  const openMarket = useCallback(
    (venueRef: string) => router.push({
      pathname: '/market/[venueRef]',
      params: { venueRef },
    }),
    [router],
  );
  const count = entries.length;
  const renderRow = useCallback(
    ({ item, index }: { readonly item: MarketTableEntry; readonly index: number }) => (
      <MarketTableRow
        compact={compact}
        entry={item}
        first={index === 0}
        favorite={favorites.has(item.market.venueRef)}
        gutter={gutter}
        onFavorite={toggleFavorite}
        index={index}
        last={index === count - 1}
        onSelect={openMarket}
      />
    ),
    [compact, count, favorites, gutter, openMarket, toggleFavorite],
  );

  return (
    <AppScreen scroll={false}>
      <Animated.FlatList
        bounces={false}
        contentContainerStyle={styles.container}
        data={entries}
        initialNumToRender={14}
        keyExtractor={(entry) => entry.market.venueRef}
        ListHeaderComponent={(
          <View>
            <View style={[styles.header, { paddingHorizontal: gutter }]}>
              <Text accessibilityRole="header" style={styles.title}>Markets</Text>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Icon3D name="trend" size={TITLE_ICON} />
              </View>
            </View>
            <View style={[styles.search, { paddingHorizontal: gutter }]}>
              <SearchField flush onChangeText={setQuery} placeholder="Search markets" value={query} />
            </View>
            <View style={styles.filters}>
              <MarketFilters counts={counts} filter={filter} inset={gutter} onFilter={setFilter} />
            </View>
            {venueStatus === 'error' ? (
              <Text accessibilityRole="alert" style={styles.notice}>
                Prices reconnecting. Trading paused until they are current.
              </Text>
            ) : null}
          </View>
        )}
        ListEmptyComponent={(
          <MarketListPlaceholder
            compact={compact}
            gutter={gutter}
            filter={filter}
            onClearSearch={() => setQuery('')}
            onShowAll={() => setFilter('all')}
            query={query}
            status={venueStatus}
          />
        )}
        keyboardShouldPersistTaps="handled"
        maxToRenderPerBatch={14}
        renderItem={renderRow}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        // Three viewports of rows kept mounted rather than five. The catalog runs to a
        // hundred and fifty markets, so the further this was scrolled the more rows were
        // realized and re-rendered on every price batch. Remounting a row is cheap now
        // that its logo is decoded once and cached, so holding fewer of them is the
        // better trade.
        windowSize={3}
      />
    </AppScreen>
  );
}

/**
 * Matches a market on its ticker or its full name, so "sol", "SOL" and "solana"
 * all find the same row. Blank query matches everything.
 */
/** A row's 24h move in basis points, or null while its price is stale or unreported. */
function moveOf(row: MarketTableEntry): number | null {
  return row.venue === null || row.venue.priceStale ? null : row.venue.change24hBps;
}

function matches(market: MarketTableEntry['market'], query: string): boolean {
  const needle = query.trim().toLowerCase();

  if (needle.length === 0) return true;

  return market.baseAsset.toLowerCase().includes(needle) ||
    market.displayName.toLowerCase().includes(needle);
}

function joinMarkets<
  Market extends MarketTableEntry['market'],
  Snapshot extends NonNullable<MarketTableEntry['venue']> & { readonly venueRef: string },
>(
  markets: readonly Market[],
  snapshots: readonly Snapshot[],
  query: string,
  detail: (snapshot: Snapshot) => string,
): MarketTableEntry[] {
  const byMarket = new Map(snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));
  return markets.filter((market) => matches(market, query)).map((market) => {
    const snapshot = byMarket.get(market.venueRef) ?? null;
    return { market, venue: snapshot, detailText: snapshot === null ? '' : detail(snapshot) };
  });
}

/** Rows to shimmer before the venue's first answer — roughly a phone's worth. */
const PLACEHOLDER_ROWS = 9;

/**
 * What stands in for the table when it has no rows.
 *
 * A wait is shown as the table itself, shimmering, rather than as a line of status
 * text: the shape of what is coming is more informative than a word about it, and
 * it means the screen never swaps one kind of content for another. Text is reserved
 * for the two cases where no rows is the answer — a search with no match, and a
 * venue that returned nothing.
 */
function MarketListPlaceholder({
  compact,
  filter,
  gutter,
  onClearSearch,
  onShowAll,
  query,
  status,
  style,
}: {
  readonly compact: boolean;
  readonly filter: MarketFilter;
  readonly gutter: number;
  readonly onClearSearch: () => void;
  readonly onShowAll: () => void;
  readonly query: string;
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  /** The list's empty slot passes its own style; merged onto the root so it can fill the space. */
  readonly style?: StyleProp<ViewStyle>;
}) {
  const searching = query.trim().length > 0;
  const showAll = { label: 'Show all markets', onPress: onShowAll };

  if (searching) {
    return (
      <EmptyResult
        action={{ label: 'Clear search', onPress: onClearSearch }}
        icon="grid"
        style={style}
        title={`No market matches “${query.trim()}”`}
      />
    );
  }
  if (filter === 'favorites') {
    return (
      <EmptyResult
        action={showAll}
        hint="Long-press any market to add it here."
        icon="star"
        style={style}
        title="No favorites yet"
      />
    );
  }
  if (status === 'ready' && filter !== 'all') {
    return (
      <EmptyResult
        action={showAll}
        icon={filter === 'gainers' ? 'up' : 'down'}
        style={style}
        title={filter === 'gainers' ? 'No market is up over 24h' : 'No market is down over 24h'}
      />
    );
  }
  if (status === 'ready') {
    return <EmptyResult icon="grid" style={style} title="No markets reported by Phoenix" />;
  }

  return (
    <View accessibilityLabel="Loading markets" accessibilityRole="progressbar" style={style}>
      {Array.from({ length: PLACEHOLDER_ROWS }, (_unused, index) => (
        <MarketTableSkeletonRow
          compact={compact}
          first={index === 0}
          gutter={gutter}
          key={index}
          last={index === PLACEHOLDER_ROWS - 1}
        />
      ))}
    </View>
  );
}

const TITLE_ICON = dp(32);

const styles = StyleSheet.create({
  // No side padding: the list runs edge to edge; the title and search carry the gutter themselves.
  container: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingTop: spacing.md,
    // The floating tab bar draws over the list, so the last row buys its own room.
    paddingBottom: TAB_BAR_CLEARANCE,
  },
  // The screen's title with its 3D mark, the same pairing the tab bar shows for this tab.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  search: { marginBottom: spacing.sm },
  title: { ...typography.cardHeading, color: colors.textPrimary, includeFontPadding: false },
  filters: { marginBottom: spacing.sm },
  // Not an error colour: the data is reconnecting, not failing. 7.36:1 on the surface.
  notice: {
    ...typography.caption,
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
