import { NATIVE_MINT } from '@solana/spl-token';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Keyboard, StyleSheet, Text, View, useWindowDimensions, type ListRenderItem } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { PressableScale } from '@/components/ui/PressableScale';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import { cachedBalances } from '@/features/account/hooks/walletBalanceCache';
import { EventsTimeline } from '@/features/home/components/EventsTimeline';
import { splitEvents } from '@/features/home/components/eventsMath';
import { NewsArticleCard } from '@/features/home/components/NewsArticleCard';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { OpenKey } from '@/features/home/components/OpenKey';
import { StarToggle } from '@/features/home/components/StarToggle';
import { aliasWords, isFedEvent, searchCategory } from '@/features/home/components/searchCategories';
import { searchHints } from '@/features/home/components/searchHints';
import { matchesSearch, searchWords, tokenMintFromSearch } from '@/features/home/components/searchMatching';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { useSearchTokens } from '@/features/home/hooks/useSearchTokens';
import { rememberTokenDetailsSelection } from '@/features/home/tokenDetailsSelection';
import {
  TokenPickerRow, TokenPickerSkeletonRow, trendingTokenMarket, useTrendingSwapFeed,
} from '@/features/portfolio/public';
import { MarketTableRow, usePhoenixMarkets, type MarketTableEntry } from '@/features/trade/public';
import { PriceAlertBell, useSpotBookmarks } from '@/features/price-alerts/public';
import { alertAssetKey, type AlertAsset } from '@/integrations/price-alerts/protocol';
import { formatPhoenixRatePercent } from '@/integrations/perps/phoenix/phoenixMarketData';
import type { MajorFinanceEvent, MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { openActionCard, openPriceAlerts, type ActionCardKind } from '@/storage/actionCard';
import { showAppToast } from '@/storage/appToast';
import { readMarketBookmarks, setSpotBookmark, subscribeMarketBookmarks, toggleMarketBookmark } from '@/storage/marketBookmarks';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp } from '@/theme/density';

const SOL: SwapToken = { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null };

type Place = { readonly key: string; readonly label: string; readonly icon: Icon3DName; readonly run: () => void };
/** One line of the results, each drawn by the component that already draws it elsewhere in the app. */
type Item =
  | { readonly type: 'heading'; readonly key: string; readonly title: string }
  | { readonly type: 'place'; readonly key: string; readonly place: Place }
  | { readonly type: 'perp'; readonly key: string; readonly entry: MarketTableEntry; readonly index: number }
  | { readonly type: 'token'; readonly key: string; readonly token: SwapToken & { readonly market?: ReturnType<typeof trendingTokenMarket>['market'] } }
  | { readonly type: 'news'; readonly key: string; readonly article: MarketNewsArticle }
  | { readonly type: 'events'; readonly key: string; readonly events: readonly MajorFinanceEvent[] };

/**
 * Search across Perpal, and every result shown the way the app already shows it: perps as the Trade list's
 * market cards (tap to open, long-press to favourite), tokens as the swap picker's token cards (tap for
 * details), stories as the news cards, releases on the events timeline, and screens as flat rows with their
 * 3D mark and an open key. One flat list, so it scrolls as one and draws only what is on screen.
 *
 * Nothing until the reader types: the screen opens with the keyboard up and one line on what can be
 * found. A pasted mint (or Solscan link) goes straight to its details. The query is filtered on
 * a deferred copy, so typing stays instant while the list catches up.
 */
export function SearchScreen() {
  const router = useRouter();
  const gutter = useContentGutter();
  const { width } = useWindowDimensions();
  const compact = width < layout.compactWidth;
  const config = readAppConfig();
  const api = config.ok ? config.value.api : null;
  const phoenix = config.ok ? config.value.perps : null;
  const { mainWalletAddress, signer } = useTradingSession();
  const venue = usePhoenixMarkets(phoenix?.phoenixApiOrigin ?? '', '', '');
  const { data } = useMarketBriefing(api?.marketBriefingUrl ?? '');
  const bookmarks = useSyncExternalStore(subscribeMarketBookmarks, readMarketBookmarks, readMarketBookmarks);
  const spotBookmarks = useSpotBookmarks(mainWalletAddress);
  const spotFavorites = useMemo(() => new Set(spotBookmarks.map(alertAssetKey)), [spotBookmarks]);
  const favorites = useMemo(() => new Set(bookmarks), [bookmarks]);
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const [autoMint, setAutoMint] = useState<string | null>(null);
  const focused = useRef(false);
  const leaving = useRef(false);
  const normalized = deferred.trim();
  const mint = tokenMintFromSearch(normalized);
  const publicTokenQuery = /^(?:https?:|solana:)|\b(?:news|history|failed|pending|address|receipt)\b/iu.test(normalized)
    ? '' : normalized;
  const category = useMemo(() => searchCategory(normalized), [normalized]);
  const { tokens: remote, pending, failed } = useSearchTokens(api?.origin ?? null, category.tokens === null ? publicTokenQuery : '', mint, signer);
  // A token category (`memecoins`, `trending coins`) loads that whole list, as the swap picker does.
  const feed = useTrendingSwapFeed(api?.origin ?? null, category.tokens ?? 'trending', category.tokens !== null);
  // The same turning suggestions as Home's bar, the coins with their own logos once the catalog has them.
  const btcLogo = venue.markets.find((market) => market.baseAsset === 'BTC')?.iconUrl ?? '';
  const ethLogo = venue.markets.find((market) => market.baseAsset === 'ETH')?.iconUrl ?? '';
  const hints = useMemo(() => searchHints(new Map([['BTC', btcLogo], ['ETH', ethLogo]])), [btcLogo, ethLogo]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    leaving.current = false;
    return () => {
      focused.current = false;
      setAutoMint(null);
    };
  }, []));
  const leaveForCard = useCallback((kind: ActionCardKind) => {
    if (!focused.current || leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    router.dismissTo('/home');
    openActionCard(kind);
  }, [router]);
  const go = useCallback((href: Href) => {
    Keyboard.dismiss();
    router.push(href);
  }, [router]);
  const openTokenDetails = useCallback((token: SwapToken) => {
    if (!focused.current || leaving.current) return;
    leaving.current = true;
    rememberTokenDetailsSelection(token);
    go({ pathname: '/token/[mint]', params: { mint: token.mint } } as Href);
  }, [go]);
  const showAlerts = useCallback((asset?: AlertAsset) => {
    if (!focused.current || leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    router.dismissTo('/home');
    openPriceAlerts(asset === undefined ? 'manage' : 'setup', asset);
  }, [router]);
  const openMarket = useCallback((venueRef: string) => go({ pathname: '/market/[venueRef]', params: { venueRef } }), [go]);
  const toggleFavorite = useCallback((venueRef: string, symbol: string) => {
    const adding = !readMarketBookmarks().includes(venueRef);
    toggleMarketBookmark(venueRef);
    void Haptics.selectionAsync();
    showAppToast({ outcome: 'success', message: adding ? `${symbol} added to favorites` : `${symbol} removed` });
  }, []);

  const wallet = cachedBalances(null, mainWalletAddress)?.balances;
  const seedTokens = useMemo(() => {
    const byMint = new Map<string, SwapToken>([[SOL.mint, SOL]]);
    const usdc = phoenix?.usdcMint;
    if (usdc) byMint.set(usdc, { mint: usdc, symbol: 'USDC', name: 'USD Coin', decimals: 6, imageUrl: null });
    for (const holding of wallet?.mainWallet?.holdings ?? []) {
      if (holding.baseUnits <= 0n || !isSwapTokenDecimals(holding.decimals) || byMint.has(holding.mint)) continue;
      const metadata = wallet?.tokenMetadata.get(holding.mint);
      byMint.set(holding.mint, {
        mint: holding.mint, decimals: holding.decimals,
        symbol: metadata?.symbol ?? holding.mint.slice(0, 6), imageUrl: metadata?.imageUrl ?? null,
      });
    }
    return byMint;
  }, [phoenix?.usdcMint, wallet?.mainWallet, wallet?.tokenMetadata]);
  const exact = mint === null ? undefined : seedTokens.get(mint) ?? remote.find((entry) => entry.mint === mint);
  const autoToken = exact?.mint === autoMint ? exact : undefined;
  useEffect(() => {
    if (autoToken !== undefined && tokenMintFromSearch(query.trim()) === autoToken.mint) {
      openTokenDetails(autoToken);
    }
  }, [autoToken, openTokenDetails, query]);

  const places = useMemo<readonly Place[]>(() => [
    { key: 'swap', label: 'Swap', icon: 'swap', run: () => leaveForCard('swap') },
    { key: 'receive', label: 'Receive', icon: 'receive', run: () => leaveForCard('receive') },
    { key: 'price-alerts', label: 'Price alerts', icon: 'bell', run: () => showAlerts() },
    { key: 'withdraw', label: 'Send', icon: 'withdraw', run: () => leaveForCard('withdraw') },
    { key: 'market-mood', label: 'Fear & Greed', icon: 'gauge', run: () => leaveForCard('market-mood') },
    { key: 'history', label: 'History', icon: 'clock', run: () => go('/history') },
    { key: 'markets', label: 'Perps markets', icon: 'grid', run: () => go('/trade') },
    { key: 'portfolio', label: 'Portfolio', icon: 'pie', run: () => go('/portfolio') },
    { key: 'profile', label: 'Profile', icon: 'person', run: () => go('/account') },
    { key: 'news', label: 'Market news', icon: 'news', run: () => go('/news') },
    { key: 'events', label: 'Events', icon: 'calendar', run: () => go({ pathname: '/news', params: { tab: 'events' } }) },
  ], [go, leaveForCard, showAlerts]);

  const items = useMemo<readonly Item[]>(() => {
    if (normalized === '') return [];
    const words = searchWords(normalized);
    // A coin's name also finds it by ticker (`bitcoin` finds BTC).
    const aliased = aliasWords(words);
    const either = (...fields: readonly string[]) => matchesSearch(words, ...fields) || matchesSearch(aliased, ...fields);
    const out: Item[] = [];
    const section = (title: string, rows: readonly Item[]) => {
      if (rows.length === 0) return;
      out.push({ type: 'heading', key: `heading:${title}`, title }, ...rows);
    };
    const tokensOnly = category.tokens !== null;
    if (mint === null && !tokensOnly) {
      section('In Perpal', places.filter((place) => either(place.label, place.key))
        .map((place) => ({ type: 'place', key: `place:${place.key}`, place })));
      const byRef = new Map(venue.snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));
      const markets = category.allPerps
        ? [...venue.markets].sort((a, b) => compareVolume(byRef.get(b.venueRef)?.volume24h.baseUnits, byRef.get(a.venueRef)?.volume24h.baseUnits)).slice(0, 20)
        : venue.markets.filter((market) => either(market.baseAsset, market.displayName, 'perps')).slice(0, 8);
      section('Perps', markets.map((market, index) => {
        const snapshot = byRef.get(market.venueRef) ?? null;
        const entry: MarketTableEntry = {
          market,
          venue: snapshot,
          detailText: snapshot === null ? '' : `Funding ${formatPhoenixRatePercent(snapshot.fundingRate)}`,
        };
        return { type: 'perp', key: `perp:${market.venueRef}`, entry, index };
      }));
    }
    if (tokensOnly) {
      const title = category.tokens === 'memes' ? 'Memecoins' : category.tokens === 'traded' ? 'Top traded' : 'Trending coins';
      section(title, feed.tokens.map((token) => ({ type: 'token', key: `token:${token.mint}`, token: trendingTokenMarket(token) })));
    } else if (!category.allNews && category.events === null && !category.allPerps) {
      const tokenRows = new Map(Array.from(seedTokens.values())
        .filter((token) => either(token.symbol, token.name ?? ''))
        .map((token) => [token.mint, token]));
      for (const token of remote) tokenRows.set(token.mint, token);
      const spot = (mint === null ? Array.from(tokenRows.values()) : exact === undefined ? [] : [exact])
        .sort((a, b) => Number(b.symbol.toLowerCase() === normalized.toLowerCase()) - Number(a.symbol.toLowerCase() === normalized.toLowerCase()))
        .slice(0, 10);
      section('Tokens', spot.map((token) => ({ type: 'token', key: `token:${token.mint}`, token })));
    }
    if (mint === null && !tokensOnly && data !== null) {
      const events = category.events === 'all' ? data.events
        : category.events === 'fed' ? data.events.filter((event) => isFedEvent(event.event))
          : category.allNews || category.allPerps ? []
            : data.events.filter((event) => either(event.event, /inflation/i.test(event.event) ? 'CPI' : ''));
      if (events.length > 0) out.push({ type: 'events', key: 'events', events });
      const news = category.allNews ? data.news.slice(0, 20)
        : category.events !== null || category.allPerps ? []
          : data.news.filter((article) => matchesSearch(words.filter((word) => word !== 'news'),
            article.headline, article.source, ...article.relatedTokens.flatMap((token) => [token.name, token.symbol]))
            || matchesSearch(aliased, ...article.relatedTokens.map((token) => token.symbol))).slice(0, 6);
      section('News', news.map((article) => ({ type: 'news', key: `news:${article.url}`, article })));
    }
    return out;
  }, [category, data, exact, feed.tokens, mint, normalized, places, remote, seedTokens, venue.markets, venue.snapshots]);

  const renderItem = useCallback<ListRenderItem<Item>>(({ item }) => {
    switch (item.type) {
      case 'heading':
        return <Text accessibilityRole="header" style={[styles.heading, { paddingHorizontal: gutter }]}>{item.title}</Text>;
      case 'perp':
        // The Trade list's own card, which carries its own inset onto the gutter.
        return (
          <MarketTableRow
            compact={compact}
            entry={item.entry}
            favorite={favorites.has(item.entry.market.venueRef)}
            index={item.index}
            onFavorite={toggleFavorite}
            onSelect={openMarket}
          />
        );
      case 'token': {
        const asset = { kind: 'token', token: item.token } as const;
        const bookmarked = spotFavorites.has(item.token.mint);
        return (
          <View style={[styles.cell, styles.spotRow, { paddingHorizontal: gutter }]}>
            <View style={styles.spotResult}>
              <TokenPickerRow
                balance={null}
                logoUrl={item.token.imageUrl}
                market={item.token.market ?? null}
                onPress={() => openTokenDetails(item.token)}
                selected={false}
                source={item.token.name ?? `${item.token.mint.slice(0, 4)}…${item.token.mint.slice(-4)}`}
                symbol={item.token.symbol}
              />
            </View>
            {mainWalletAddress === null ? null : (
              <StarToggle
                ink={colors.textSecondary}
                label={bookmarked ? `Remove ${item.token.symbol} bookmark` : `Bookmark ${item.token.symbol}`}
                on={bookmarked}
                onToggle={() => setSpotBookmark(mainWalletAddress, asset, !bookmarked)}
              />
            )}
            <PriceAlertBell asset={asset} onPress={() => showAlerts(asset)} />
          </View>
        );
      }
      case 'news':
        return <View style={[styles.cell, { paddingHorizontal: gutter }]}><NewsArticleCard article={item.article} /></View>;
      case 'events': {
        const split = splitEvents(item.events, [], Date.now());
        return (
          <View style={[styles.events, { paddingHorizontal: gutter }]}>
            <EventsTimeline ahead={split.ahead} past={split.past} />
          </View>
        );
      }
      case 'place':
        return <View style={[styles.cell, { paddingHorizontal: gutter }]}><PlaceRow place={item.place} /></View>;
    }
  }, [compact, favorites, gutter, mainWalletAddress, openMarket, openTokenDetails, showAlerts, spotFavorites, toggleFavorite]);

  const change = (value: string) => {
    setQuery(value);
    setAutoMint(value.length - query.length > 8 ? tokenMintFromSearch(value) : null);
  };
  const typed = query.trim() !== '';
  const loading = pending || (category.tokens !== null && feed.loading) || normalized !== query.trim();
  return (
    <AppScreen scroll={false}>
      <View style={[styles.top, { paddingHorizontal: gutter }]}>
        <NewsScreenHeader fallback="/home" title="Search" />
        <SearchField
          autoCapitalize="none"
          autoFocus
          flush
          hints={hints}
          onChangeText={change}
          placeholder="Perps, tokens, news, events"
          prominent
          value={query}
        />
      </View>
      <FlatList
        contentContainerStyle={[styles.content, items.length === 0 && styles.contentEmpty]}
        data={items}
        initialNumToRender={10}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={keyOf}
        // Looking: the token cards' own shapes, held until they land. Nothing to say while it looks.
        ListEmptyComponent={!typed ? <IdleMark /> : loading ? <LoadingRows gutter={gutter} /> : (
          <EmptyResult icon="search" style={styles.empty} title={mint !== null || failed ? 'Couldn’t find that token' : 'No results'} />
        )}
        ListFooterComponent={typed && items.length > 0 && loading ? <LoadingRows count={2} gutter={gutter} /> : null}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        style={styles.results}
        windowSize={7}
      />
    </AppScreen>
  );
}

/** Before anything is typed: the search mark alone, the bar's turning hints say what can be found. */
function IdleMark() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.idle}>
      <Icon3D name="search" size={dp(72)} />
    </View>
  );
}

/** Token cards' shapes while a lookup runs, so the results land where they were held. */
function LoadingRows({ count = 4, gutter }: { readonly count?: number; readonly gutter: number }) {
  return (
    <View accessibilityLabel="Searching" accessibilityRole="progressbar" style={[styles.loading, { paddingHorizontal: gutter }]}>
      {Array.from({ length: count }, (_, at) => <TokenPickerSkeletonRow key={at} />)}
    </View>
  );
}

function compareVolume(a: bigint | undefined, b: bigint | undefined): number {
  const x = a ?? -1n;
  const y = b ?? -1n;
  return x === y ? 0 : x > y ? 1 : -1;
}

function keyOf(item: Item): string {
  return item.key;
}

/** A screen or action in the app, as Home's rows are drawn: its 3D mark, its name, and an open key. */
function PlaceRow({ place }: { readonly place: Place }) {
  return (
    <PressableScale accessibilityLabel={place.label} accessibilityRole="button" onPress={place.run} pressedScale={0.985} style={styles.place}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={place.icon} size={dp(28)} />
      </View>
      <Text style={styles.placeLabel}>{place.label}</Text>
      <OpenKey />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // The header and the field, held above the results: 12 between them, 8 under the field.
  top: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center', gap: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.xs },
  results: { flex: 1 },
  content: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center', paddingBottom: spacing.xl },
  // Poppins SemiBold 15, 16.9:1 on the page; 16 above a section, 8 to its first result.
  heading: { ...typography.moodLabel, paddingTop: spacing.md, paddingBottom: spacing.xs, color: colors.textPrimary },
  cell: { marginBottom: spacing.xs },
  spotRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  spotResult: { flex: 1, minWidth: 0 },
  events: { paddingTop: spacing.md },
  // With nothing listed, the list takes the room under the field and the empty state sits in its middle.
  contentEmpty: { flexGrow: 1 },
  empty: { flexGrow: 1, justifyContent: 'center', paddingTop: 0, paddingBottom: spacing.xxl },
  idle: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: spacing.xxl },
  loading: { gap: spacing.xs, paddingTop: spacing.md },
  // Flat white, as Home's rows: the 24 corner, 56 tall, 12 between its parts.
  place: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  // Poppins SemiBold 16, 16.9:1 on white.
  placeLabel: { ...typography.optionTitle, flex: 1, minWidth: 0, color: colors.textPrimary },
});
