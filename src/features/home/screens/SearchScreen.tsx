import { NATIVE_MINT } from '@solana/spl-token';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useIsFocused, useRouter, type Href } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, Keyboard, StyleSheet, Text, View, useWindowDimensions, type ListRenderItem } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { EmptyResult } from '@/components/feedback/EmptyResult';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { PressableScale } from '@/components/ui/PressableScale';
import { SearchField } from '@/components/ui/SearchField';
import { readAppConfig } from '@/config/appConfig';
import { cachedBalances } from '@/features/account/hooks/walletBalanceCache';
import { EventsTimeline } from '@/features/home/components/EventsTimeline';
import { marketEventKey, splitEvents } from '@/features/home/components/eventsMath';
import { NewsArticleCard } from '@/features/home/components/NewsArticleCard';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { OpenKey } from '@/features/home/components/OpenKey';
import { SpotSearchRow, SpotSearchRowSkeleton } from '@/features/home/components/SpotSearchRow';
import { StarToggle } from '@/features/home/components/StarToggle';
import { isFedEvent } from '@/features/home/components/searchCategories';
import { searchHints } from '@/features/home/components/searchHints';
import { globalSearchIntent, normalizeSearchText, rankSearchResults, tokenMintFromSearch } from '@/features/home/components/searchMatching';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { useSearchTokens } from '@/features/home/hooks/useSearchTokens';
import { rememberTokenDetailsSelection } from '@/features/home/tokenDetailsSelection';
import {
  trendingTokenMarket, useTrendingSwapFeed,
} from '@/features/portfolio/public';
import { MarketTableRow, usePhoenixMarkets, type MarketTableEntry } from '@/features/trade/public';
import { PriceAlertBell, useSpotBookmarks } from '@/features/price-alerts/public';
import { alertAssetKey, type AlertAsset } from '@/integrations/price-alerts/protocol';
import { formatPhoenixRatePercent } from '@/integrations/perps/phoenix/phoenixMarketData';
import { hasCoinGeckoNewsData, type MajorFinanceEvent, type MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { isSwapTokenDecimals, type SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { openActionCard, openPriceAlerts, type ActionCardKind } from '@/storage/actionCard';
import { showAppToast } from '@/storage/appToast';
import { readMarketBookmarks, setSpotBookmark, subscribeMarketBookmarks, toggleMarketBookmark } from '@/storage/marketBookmarks';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp } from '@/theme/density';
import { usePushLanded } from '@/navigation/usePushLanded';
import Animated, { FadeIn } from 'react-native-reanimated';
const LIST_IN = FadeIn.duration(motion.valueFadeMs);

const SOL: SwapToken = { mint: NATIVE_MINT.toBase58(), symbol: 'SOL', name: 'Solana', decimals: 9, imageUrl: null };

type Place = { readonly key: string; readonly label: string; readonly keywords: string; readonly icon: Icon3DName; readonly run: () => void };
type SearchToken = SwapToken & { readonly market?: ReturnType<typeof trendingTokenMarket>['market'] };
/** One line of the results, each drawn by the component that already draws it elsewhere in the app. */
type Item =
  | { readonly type: 'heading'; readonly key: string; readonly title: string; readonly credit?: string | undefined }
  | { readonly type: 'place'; readonly key: string; readonly place: Place }
  | { readonly type: 'perp'; readonly key: string; readonly entry: MarketTableEntry; readonly index: number }
  | { readonly type: 'token'; readonly key: string; readonly token: SearchToken; readonly verified: boolean }
  | { readonly type: 'news'; readonly key: string; readonly article: MarketNewsArticle }
  | { readonly type: 'events'; readonly key: string; readonly events: ReturnType<typeof splitEvents>; readonly markNext: boolean };

const NO_ITEMS: readonly Item[] = [];
/** The suggestions shown before anything is typed: a short list of each, so they fit a screen. */
const IDLE_TOKENS = 5;
const IDLE_PERPS = 4;
const IDLE_PLACES: readonly string[] = ['swap', 'price-alerts', 'news', 'events'];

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
  const briefing = useMarketBriefing(api?.marketBriefingUrl ?? '');
  const bookmarks = useSyncExternalStore(subscribeMarketBookmarks, readMarketBookmarks, readMarketBookmarks);
  const spotBookmarks = useSpotBookmarks(mainWalletAddress);
  const spotFavorites = useMemo(() => new Set(spotBookmarks.map(alertAssetKey)), [spotBookmarks]);
  const favorites = useMemo(() => new Set(bookmarks), [bookmarks]);
  const [query, setQuery] = useState('');
  const input = query.trim();
  const intent = useMemo(() => globalSearchIntent(input), [input]);
  const deferred = useDeferredValue(intent);
  const [autoMint, setAutoMint] = useState<string | null>(null);
  const focused = useRef(false);
  const leaving = useRef(false);
  const { category, mint } = intent;
  const screenFocused = useIsFocused();
  const landed = usePushLanded();
  // Read for a token category, and for the trending suggestions shown before anything is typed.
  const feed = useTrendingSwapFeed(api?.origin ?? null, category.tokens ?? 'trending',
    screenFocused && mint === null && (category.tokens !== null || intent.text === ''));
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
    if (!focused.current || leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    router.push(href);
  }, [router]);
  const openTokenDetails = useCallback((token: SwapToken) => {
    if (!focused.current || leaving.current) return;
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
  const openEvent = useCallback((event: MajorFinanceEvent) => go({
    pathname: '/news', params: { tab: 'events', event: marketEventKey(event) },
  }), [go]);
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
    for (const asset of spotBookmarks) {
      if (asset.kind === 'token' && !byMint.has(asset.token.mint)) byMint.set(asset.token.mint, asset.token);
    }
    return byMint;
  }, [phoenix?.usdcMint, spotBookmarks, wallet?.mainWallet, wallet?.tokenMetadata]);
  const localMint = mint === null ? undefined : seedTokens.get(mint);
  const { tokens: remote, pending, failed } = useSearchTokens(
    localMint === undefined ? api?.origin ?? null : null, intent.tokenQuery, mint, signer,
  );
  const exact = mint === null ? undefined : localMint ?? remote.find((entry) => entry.mint === mint);
  const exactVerified = mint !== null &&
    remote.some((token) => token.mint === mint && 'jupiterVerified' in token && token.jupiterVerified === true);
  const autoToken = exact?.mint === autoMint ? exact : undefined;
  useEffect(() => {
    if (autoToken !== undefined && mint === autoToken.mint) {
      openTokenDetails(autoToken);
    }
  }, [autoToken, mint, openTokenDetails]);

  const places = useMemo<readonly Place[]>(() => [
    { key: 'swap', label: 'Swap', keywords: 'exchange convert spot', icon: 'swap', run: () => leaveForCard('swap') },
    { key: 'receive', label: 'Receive', keywords: 'deposit wallet address', icon: 'receive', run: () => leaveForCard('receive') },
    { key: 'price-alerts', label: 'Price alerts', keywords: 'notifications watchlist bookmarks', icon: 'bell', run: () => showAlerts() },
    { key: 'withdraw', label: 'Send', keywords: 'withdrawals transfers', icon: 'withdraw', run: () => leaveForCard('withdraw') },
    { key: 'market-mood', label: 'Fear & Greed', keywords: 'fear and greed market sentiment', icon: 'gauge', run: () => leaveForCard('market-mood') },
    { key: 'history', label: 'History', keywords: 'activity transactions receipts', icon: 'clock', run: () => go('/history') },
    { key: 'markets', label: 'Perps markets', keywords: 'trade futures perpetuals', icon: 'grid', run: () => go('/trade') },
    { key: 'portfolio', label: 'Portfolio', keywords: 'wallet holdings assets positions balance', icon: 'pie', run: () => go('/portfolio') },
    { key: 'profile', label: 'Profile', keywords: 'account settings', icon: 'person', run: () => go('/account') },
    { key: 'news', label: 'Market news', keywords: 'headlines stories', icon: 'news', run: () => go('/news') },
    { key: 'events', label: 'Events', keywords: 'macro calendar economic releases fed', icon: 'calendar', run: () => go({ pathname: '/news', params: { tab: 'events' } }) },
  ], [go, leaveForCard, showAlerts]);

  const items = useMemo<readonly Item[]>(() => {
    if (intent !== deferred) return NO_ITEMS;
    // Before anything is typed: what people open most, ready to tap (the field stays empty): the coins
    // trending now, the busiest perps, and a few places in the app. Each section appears once its data has.
    if (intent.mint === null && intent.text === '') {
      const idle: Item[] = [];
      const trending = feed.tokens.slice(0, IDLE_TOKENS);
      if (trending.length > 0) {
        idle.push({ type: 'heading', key: 'heading:Trending now', title: 'Trending now' },
          ...trending.map((token) => tokenItem(trendingTokenMarket(token), token.jupiterVerified === true)));
      }
      const byRef = new Map(venue.snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));
      const busiest = [...venue.markets]
        .sort((a, b) => compareVolume(byRef.get(b.venueRef)?.volume24h.baseUnits, byRef.get(a.venueRef)?.volume24h.baseUnits))
        .slice(0, IDLE_PERPS);
      if (busiest.length > 0) {
        idle.push({ type: 'heading', key: 'heading:Top perps', title: 'Top perps' }, ...busiest.map((market, index) => {
          const snapshot = byRef.get(market.venueRef) ?? null;
          return {
            type: 'perp' as const, key: `perp:${market.venueRef}`, index,
            entry: { market, venue: snapshot, detailText: snapshot === null ? '' : `Funding ${formatPhoenixRatePercent(snapshot.fundingRate)}` },
          };
        }));
      }
      const shortcuts = places.filter((place) => IDLE_PLACES.includes(place.key));
      idle.push({ type: 'heading', key: 'heading:Shortcuts', title: 'Shortcuts' },
        ...shortcuts.map((place) => ({ type: 'place' as const, key: `place:${place.key}`, place })));
      return idle;
    }
    const { mint, category, match, matchTopic } = deferred;
    if (mint !== null) return exact === undefined ? NO_ITEMS : [
      { type: 'heading', key: 'heading:Tokens', title: 'Tokens', credit: 'asOfMs' in exact ? 'Data provided by CoinGecko' : undefined },
      tokenItem(exact, exactVerified),
    ];
    const out: Item[] = [];
    const section = (title: string, rows: readonly Item[], credit?: string) => {
      if (rows.length === 0) return;
      out.push({ type: 'heading', key: `heading:${title}`, title, credit }, ...rows);
    };
    section('In Perpal', rankSearchResults(places, (place) => match(place.label, place.key, place.keywords))
      .map((place) => ({ type: 'place', key: `place:${place.key}`, place })));

    const discovery = new Map(category.tokens === null ? [] : feed.tokens.map((token) => [token.mint, token] as const));
    const matchingTokens = new Map(seedTokens);
    for (const token of remote) matchingTokens.set(token.mint, token);
    for (const [key, token] of discovery) matchingTokens.set(key, token);
    const remoteMarkets = new Map(remote.flatMap((token) => 'change24hPct' in token ? [[token.mint, token] as const] : []));
    const isVerified = (mint: string) => (remoteMarkets.get(mint)?.jupiterVerified ?? discovery.get(mint)?.jupiterVerified) === true;
    const spot = rankSearchResults([...matchingTokens.values()], (token) => matchTopic(token.symbol, token.name ?? ''), 12,
      (token) => isVerified(token.mint));
    const memeCredit = category.tokens === 'memes' ? 'Memecoin discovery by CoinGecko' : undefined;
    section('Tokens', spot.map((token) => {
      const withMarket = discovery.get(token.mint) ?? remoteMarkets.get(token.mint);
      return tokenItem(withMarket === undefined ? token : trendingTokenMarket(withMarket), isVerified(token.mint));
    }), spot.some((token) => discovery.has(token.mint)) ? memeCredit : undefined);

    const categoryAssets = new Set([...discovery.values()].filter((token) => token.name)
      .map((token) => assetSearchKey(token.symbol, token.name ?? '')));
    const byRef = new Map(venue.snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));
    const markets = category.allPerps
      ? [...venue.markets].sort((a, b) => compareVolume(byRef.get(b.venueRef)?.volume24h.baseUnits, byRef.get(a.venueRef)?.volume24h.baseUnits)).slice(0, 20)
      : rankSearchResults(venue.markets, (market) => Math.max(
        matchTopic(market.baseAsset, market.displayName, market.symbol, `${market.baseAsset} USD`, ...(market.searchTerms ?? [])),
        categoryAssets.has(assetSearchKey(market.baseAsset, market.displayName)) ? 1 : 0,
      ), 8);
    section('Perps', markets.map((market, index) => {
      const snapshot = byRef.get(market.venueRef) ?? null;
      return {
        type: 'perp', key: `perp:${market.venueRef}`, index,
        entry: { market, venue: snapshot, detailText: snapshot === null ? '' : `Funding ${formatPhoenixRatePercent(snapshot.fundingRate)}` },
      };
    }));

    const shownMints = new Set(spot.map((token) => token.mint));
    const title = category.tokens === 'memes' ? 'Memecoins' : category.tokens === 'traded' ? 'Top traded' : 'Trending coins';
    section(title, [...discovery.values()].filter((token) => !shownMints.has(token.mint)).map((token) =>
      tokenItem(trendingTokenMarket(token), isVerified(token.mint))), memeCredit);

    const data = briefing.data;
    if (data !== null) {
      const now = Date.now();
      const uniqueEvents = [...new Map(data.events.map((event) => [marketEventKey(event), event])).values()];
      const events = splitEvents(rankSearchResults(uniqueEvents, (event) => eventRank(event, deferred)), [], now);
      if (events.ahead.length > 0 || events.past.length > 0) {
        const first = events.ahead[0]?.scheduledAtMs;
        const markNext = first !== undefined && !uniqueEvents.some(({ scheduledAtMs }) => scheduledAtMs >= now && scheduledAtMs < first);
        out.push({ type: 'events', key: 'events', events, markNext });
      }

      const articles = [...new Map(data.news.map((article) => [article.url, article])).values()];
      const news = rankSearchResults(articles, (article) => {
        const related = article.relatedTokens.flatMap((token) => [token.name, token.symbol]);
        const rank = matchTopic(article.headline, article.summary ?? '', article.source, article.category, ...related);
        const inCategory = category.allNews || article.relatedTokens.some((token) => categoryAssets.has(assetSearchKey(token.symbol, token.name)));
        return Math.max(rank, matchTopic(article.headline) * 2, inCategory ? 1 : 0);
      }, category.allNews ? 20 : 6);
      section('News', news.map((article) => ({ type: 'news', key: `news:${article.url}`, article })),
        news.some(hasCoinGeckoNewsData) ? 'Market data by CoinGecko' : undefined);
    }
    return out;
  }, [briefing.data, deferred, exact, exactVerified, feed.tokens, intent, places, remote, seedTokens, venue.markets, venue.snapshots]);

  const renderItem = useCallback<ListRenderItem<Item>>(({ item }) => {
    switch (item.type) {
      case 'heading':
        if (item.credit !== undefined) return (
          <View style={[styles.creditedHeading, { paddingHorizontal: gutter }]}>
            <Text accessibilityRole="header" style={styles.headingLabel}>{item.title}</Text>
            <CoinGeckoCredit align="end" />
          </View>
        );
        return <Text accessibilityRole="header" style={[styles.heading, { paddingHorizontal: gutter }]}>{item.title}</Text>;
      case 'perp':
        // The Trade list's own card, which carries its own inset onto the gutter.
        return (
          <MarketTableRow
            compact={compact}
            entry={item.entry}
            gutter={gutter}
            favorite={favorites.has(item.entry.market.venueRef)}
            index={item.index}
            onFavorite={toggleFavorite}
            onSelect={openMarket}
          />
        );
      case 'token': {
        const asset = { kind: 'token', token: item.token } as const;
        const bookmarked = spotFavorites.has(item.token.mint);
        // The Perps card's look, with the bookmark star and the alert bell inside it at the right.
        return (
          <SpotSearchRow
            actions={(
              <>
                {mainWalletAddress === null ? null : (
                  <StarToggle
                    ink={colors.textSecondary}
                    label={bookmarked ? `Remove ${item.token.symbol} bookmark` : `Bookmark ${item.token.symbol}`}
                    on={bookmarked}
                    onToggle={() => setSpotBookmark(mainWalletAddress, asset, !bookmarked)}
                  />
                )}
                <PriceAlertBell asset={asset} compact onPress={() => showAlerts(asset)} />
              </>
            )}
            gutter={gutter}
            logoUrl={item.token.imageUrl}
            market={item.token.market ?? null}
            name={item.token.name ?? `${item.token.mint.slice(0, 4)}…${item.token.mint.slice(-4)}`}
            onPress={() => openTokenDetails(item.token)}
            symbol={item.token.symbol}
            verified={item.verified}
          />
        );
      }
      case 'news':
        return <View style={[styles.cell, { paddingHorizontal: gutter }]}><NewsArticleCard article={item.article} /></View>;
      case 'events':
        return (
          <View style={[styles.events, { paddingHorizontal: gutter }]}>
            <EventsTimeline ahead={item.events.ahead} markNext={item.markNext} onEventPress={openEvent} past={item.events.past} />
          </View>
        );
      case 'place':
        return <View style={[styles.cell, { paddingHorizontal: gutter }]}><PlaceRow place={item.place} /></View>;
    }
  }, [compact, favorites, gutter, mainWalletAddress, openEvent, openMarket, openTokenDetails, showAlerts, spotFavorites, toggleFavorite]);

  const change = (value: string) => {
    setQuery(value);
    setAutoMint(value.length - query.length > 8 ? tokenMintFromSearch(value) : null);
  };
  const typed = input !== '';
  const browse = intent.text !== '' && mint === null;
  const sourcesLoading = browse && (
    (api !== null && (briefing.status === 'loading' || briefing.status === 'idle')) ||
    (phoenix !== null && (venue.status === 'loading' || venue.status === 'idle'))
  );
  const loading = pending || (category.tokens !== null && feed.loading) || intent !== deferred;
  const tokenUnavailable = failed || (category.tokens !== null && feed.unavailable);
  const browseUnavailable = browse && (briefing.status === 'error' || (venue.status === 'error' && venue.markets.length === 0));
  const emptyTitle = tokenUnavailable ? 'Token search is unavailable'
    : browseUnavailable ? 'Search data is unavailable' : mint === null ? 'No results' : 'No matching token';
  return (
    <AppScreen scroll={false}>
      <View style={[styles.top, { paddingHorizontal: gutter }]}>
        <NewsScreenHeader fallback="/home" title="Search" />
        {/* The keyboard and the results wait for the push to land: raising the keyboard and building a
            screenful of rows during it is what made opening Search stutter. Then the field takes focus
            (remounted once, focused) and the list fades in. */}
        <SearchField autoCapitalize="none" autoFocus={landed} flush hints={hints} key={landed ? 'focus' : 'rest'}
          onChangeText={change} placeholder="Perps, tokens, news, events" prominent value={query} />
      </View>
      {landed ? <Animated.View entering={LIST_IN} style={styles.results}><FlatList
        contentContainerStyle={[styles.content, items.length === 0 && styles.contentEmpty]}
        data={items}
        initialNumToRender={10}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={keyOf}
        // Looking: the token cards' own shapes, held until they land. Nothing to say while it looks.
        ListEmptyComponent={!typed ? null : loading || sourcesLoading ? <LoadingRows gutter={gutter} />
          : <EmptyResult icon="search" style={styles.empty} title={emptyTitle} />}
        // While the trending coins are on their way, their cards' shapes hold the top of the suggestions.
        ListHeaderComponent={!typed && feed.loading && feed.tokens.length === 0 ? <LoadingRows count={3} gutter={gutter} /> : null}
        ListFooterComponent={typed && items.length > 0 && loading ? <LoadingRows count={2} gutter={gutter} /> : null}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        style={styles.results}
        windowSize={7}
      /></Animated.View> : null}
    </AppScreen>
  );
}

function tokenItem(token: SearchToken, verified: boolean): Item {
  return { type: 'token', key: `token:${token.mint}`, token, verified };
}

function assetSearchKey(symbol: string, name: string): string {
  return `${symbol.toLowerCase()}|${normalizeSearchText(name)}`;
}

function eventRank(event: MajorFinanceEvent, intent: ReturnType<typeof globalSearchIntent>): number {
  const name = normalizeSearchText(event.event);
  const inflation = /\b(?:inflation|consumer price index)\b/u.test(name);
  const rank = intent.matchTopic(event.event, inflation ? 'CPI inflation' : '');
  return intent.category.events === 'all' || (intent.category.events === 'fed' && isFedEvent(event.event))
    ? Math.max(rank, 1) : rank;
}


/** Token cards' shapes while a lookup runs, so the results land where they were held. */
function LoadingRows({ count = 4, gutter }: { readonly count?: number; readonly gutter: number }) {
  return (
    <View accessibilityLabel="Searching" accessibilityRole="progressbar" style={styles.loading}>
      {Array.from({ length: count }, (_, at) => <SpotSearchRowSkeleton gutter={gutter} key={at} />)}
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
  // The section's name at the left and its credit at the right, on one line.
  creditedHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, paddingTop: spacing.xs },
  headingLabel: { ...typography.moodLabel, color: colors.textPrimary },
  cell: { marginBottom: spacing.xs },
  events: { paddingTop: spacing.md },
  // With nothing listed, the list takes the room under the field and the empty state sits in its middle.
  contentEmpty: { flexGrow: 1 },
  empty: { flexGrow: 1, justifyContent: 'center', paddingTop: 0, paddingBottom: spacing.xxl },
  // The cards carry their own 8 under them.
  loading: { paddingTop: spacing.md },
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
