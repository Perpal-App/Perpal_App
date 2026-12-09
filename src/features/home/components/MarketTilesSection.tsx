import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { EmptyResult } from '@/components/feedback/EmptyResult';
import { Skeleton } from '@/components/feedback/Skeleton';
import { PillFilters, type PillOption } from '@/components/ui/PillFilters';
import { PressableScale } from '@/components/ui/PressableScale';
import { formatCompactUsd, formatPerpPrice, formatSignedBpsPercent } from '@/domain/money/amount';
import { StarToggle } from '@/features/home/components/StarToggle';
import { SpotBookmarks, useSpotBookmarks } from '@/features/price-alerts/public';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import type { PhoenixMarket, PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import { readMarketBookmarks, subscribeMarketBookmarks, toggleMarketBookmark } from '@/storage/marketBookmarks';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { dp, textCap } from '@/theme/density';
import { FitText } from '@/components/ui/FitText';

/** One market and the venue's current reading for it. */
export type MoverEntry = {
  readonly market: PhoenixMarket;
  readonly snapshot: PhoenixMarketSnapshot;
};

type TileFilter = 'gainers' | 'losers' | 'volume' | 'bookmarks';
const FILTERS: readonly PillOption<TileFilter>[] = [
  { id: 'volume', label: 'Top volume' },
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'bookmarks', label: 'Bookmarks' },
];
/** Enough to swipe through, few enough to stay a glance. */
const TILE_COUNT = 10;
const TILE_W = dp(180);
const GAP = spacing.sm;
const LOGO = dp(36);
const KEY = dp(36);
const TONES = ['violet', 'blue', 'peach', 'butter'] as const;
const MINUS = '\u2212';
/**
 * Home's markets, as a row of micro tiles under text filter pills: gainers, losers, the most traded, and
 * the reader's bookmarks.
 *
 * Each tile is one flat pastel face with the big 32 corner, its colour cycling tile to tile: the market's
 * logo and a star key at the top, the ticker in a round heavy face, the maximum leverage in orange with
 * the 24h volume, then the price and the 24h move in green or red (with an arrow, so it never relies on
 * colour), beside a round arrow key that says the tile opens the market. No containers on the face: the
 * words carry the colour, in the neutral inks otherwise.
 *
 * The row is a plain native scroll, swiped by hand only, snapping tile to tile, so it moves at the
 * display's rate under the finger. It runs to the screen's edges with the first tile on the gutter.
 * After a filter changes, the new tiles fade in from the start of the row. Tiles are keyed by their
 * place in the row so they can be reused, and between ticks a tile redraws only when its values change.
 */
export const MarketTilesSection = memo(function MarketTilesSection({ entries, gutter, onSelect, pending }: {
  /** Sorted by 24h change, descending. */
  readonly entries: readonly MoverEntry[];
  readonly gutter: number;
  readonly onSelect: (venueRef: string) => void;
  readonly pending: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const { mainWalletAddress } = useTradingSession();
  const spotBookmarks = useSpotBookmarks(mainWalletAddress);
  // Opens on the most traded markets.
  const [filter, setFilter] = useState<TileFilter>('volume');
  const row = useRef<ScrollView>(null);
  const fade = useSharedValue(1);
  const previousFilter = useRef(filter);
  // Start the reveal only when a new filter commits. Tapping the active filter leaves the row visible.
  useLayoutEffect(() => {
    if (previousFilter.current === filter) return;
    previousFilter.current = filter;
    row.current?.scrollTo({ x: 0, animated: false });
    if (!reduceMotion) fade.set(0);
    fade.set(reduceMotion ? 1 : withTiming(1, { duration: motion.tiles.tilesInMs, easing: Easing.out(Easing.cubic) }));
  }, [fade, filter, reduceMotion]);
  const rowStyle = useAnimatedStyle(() => ({
    opacity: fade.get(),
    transform: [{ translateX: (1 - fade.get()) * motion.tiles.drift }],
  }));
  const bookmarks = useSyncExternalStore(subscribeMarketBookmarks, readMarketBookmarks, readMarketBookmarks);
  const saved = useMemo(() => new Set(bookmarks), [bookmarks]);
  const visible = useMemo<readonly MoverEntry[]>(() => {
    if (filter === 'gainers') return entries.slice(0, TILE_COUNT);
    if (filter === 'losers') return entries.slice(-TILE_COUNT).reverse();
    if (filter === 'volume') {
      return [...entries]
        .sort((a, b) => compare(b.snapshot.volume24h.baseUnits, a.snapshot.volume24h.baseUnits))
        .slice(0, TILE_COUNT);
    }
    const byRef = new Map(entries.map((entry) => [entry.market.venueRef, entry]));
    return bookmarks.flatMap((ref) => {
      const entry = byRef.get(ref);
      return entry === undefined ? [] : [entry];
    });
  }, [bookmarks, entries, filter]);
  const placeholders = pending && (filter !== 'bookmarks' || bookmarks.length > 0);

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, { paddingHorizontal: gutter }]}>Perps</Text>
      <PillFilters inset={gutter} onSelect={setFilter} options={FILTERS} selected={filter} />
      <Animated.View style={rowStyle}>
      {/* Nothing to show: the full content width, at a tile's height, so the section does not jump. */}
      {!placeholders && visible.length === 0 ? (
        filter === 'bookmarks' && spotBookmarks.length > 0 ? null : (
        <View style={{ paddingHorizontal: gutter }}>
          <EmptyTile filter={filter} />
        </View>
        )
      ) : (
      <ScrollView
        ref={row}
        contentContainerStyle={[styles.row, { paddingHorizontal: gutter }]}
        decelerationRate="fast"
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToAlignment="start"
        snapToInterval={TILE_W + GAP}
      >
        {placeholders ? (
          [0, 1, 2].map((at) => <Skeleton height={TILE_HEIGHT} key={at} radius={radii.panel} width={TILE_W} />)
        ) : (
          <View style={styles.tiles}>
            {visible.map(({ market, snapshot }, index) => (
              <MarketTile
                baseAsset={market.baseAsset}
                bookmarked={saved.has(market.venueRef)}
                changeBps={snapshot.change24hBps}
                iconUrl={market.iconUrl}
                // Keyed by place, not by market: switching a filter hands the same ten tiles new figures, so
                // nothing mounts or unmounts (and no animated hooks are rebuilt) on the tap.
                key={`slot-${index}`}
                maxLeverage={market.maxLeverage}
                onSelect={onSelect}
                price={formatPerpPrice(snapshot.price)}
                tone={TONES[index % TONES.length]!}
                venueRef={market.venueRef}
                volume={formatCompactUsd(snapshot.volume24h)}
              />
            ))}
          </View>
        )}
      </ScrollView>
      )}
      </Animated.View>
      {filter === 'bookmarks' ? <SpotBookmarks assets={spotBookmarks} gutter={gutter} /> : null}
    </View>
  );
});

/** Its natural height: 16 + logo 36 + 8 + ticker 24 + 4 + caption 16 + 12 + price and foot 60 + 16. */
const TILE_HEIGHT = dp(192);

/**
 * One market as a micro tile. Every prop is a plain value already formatted, so the memo holds across the
 * feed's ticks: a tile redraws only when a figure it shows changes, never because a new snapshot object
 * arrived.
 */
const MarketTile = memo(function MarketTile({
  baseAsset,
  bookmarked,
  changeBps,
  iconUrl,
  maxLeverage,
  onSelect,
  price,
  tone,
  venueRef,
  volume,
}: {
  readonly baseAsset: string;
  readonly bookmarked: boolean;
  readonly changeBps: number;
  readonly iconUrl: string;
  readonly maxLeverage: number;
  readonly onSelect: (venueRef: string) => void;
  readonly price: string;
  readonly tone: (typeof TONES)[number];
  readonly venueRef: string;
  readonly volume: string;
}) {
  const market = { baseAsset, iconUrl, maxLeverage, venueRef };
  const face = light.marketTile[tone];
  const up = changeBps >= 0;
  const change = formatSignedBpsPercent(changeBps).replace('-', MINUS);
  return (
    <PressableScale
      accessibilityHint="Opens this market"
      accessibilityLabel={`${market.baseAsset}, ${price}, ${up ? 'up' : 'down'} ${change.replace(/[+\u2212]/u, '')} in 24 hours, up to ${market.maxLeverage} times leverage, volume ${volume}`}
      accessibilityRole="button"
      onPress={() => onSelect(market.venueRef)}
      pressedScale={0.97}
      style={[styles.tile, { backgroundColor: face.face }]}
    >
      {/* The logo and the star on the top line; under them the ticker across the whole tile, so a five-
          or eight-letter ticker reads in full (beside the logo and the star it had 56 points and was cut
          to two letters), then the leverage and volume. */}
      <View style={styles.head}>
        <View style={styles.top}>
          <MarketLogo size={LOGO} symbol={market.baseAsset} url={market.iconUrl} />
          <StarToggle
            ink={face.ink}
            label={bookmarked ? `Remove ${market.baseAsset} from bookmarks` : `Bookmark ${market.baseAsset}`}
            on={bookmarked}
            onToggle={() => toggleMarketBookmark(market.venueRef)}
          />
        </View>
        <View style={styles.name}>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.ticker}>{market.baseAsset}</FitText>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.caption}>
            <Text style={styles.leverage}>{`${market.maxLeverage}×`}</Text>
            {` · Vol ${volume}`}
          </FitText>
        </View>
      </View>
      {/* The price on its own line, across the tile, so a large one is never cut; under it the move at the
          left and the open key at the right. */}
      <View style={styles.figures}>
        <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.price}>{price}</FitText>
        <View style={styles.foot}>
          <FitText
            containerStyle={styles.changeBox}
            maxFontSizeMultiplier={textCap(1.15)}
            minScale={0.8}
            style={[styles.change, { color: up ? light.tileGain : light.tileLoss }]}
          >
            {`${up ? '▲' : '▼'} ${change}`}
          </FitText>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.key, { backgroundColor: face.key }]}>
            <Ionicons color={face.ink} name="arrow-up-outline" size={dp(18)} style={styles.arrow} />
          </View>
        </View>
      </View>
    </PressableScale>
  );
});

/** The row with nothing in it, as the app's other empty lists: its 3D mark and one line, on a white card. */
function EmptyTile({ filter }: { readonly filter: TileFilter }) {
  return (
    <View style={styles.empty}>
      <EmptyResult
        icon={filter === 'bookmarks' ? 'star' : 'grid'}
        style={styles.emptyBody}
        title={filter === 'bookmarks' ? 'No bookmarks yet' : 'No markets yet'}
      />
    </View>
  );
}

function compare(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? 1 : -1;
}

const styles = StyleSheet.create({
  // 12 between the title, the pills and the row.
  section: { gap: spacing.sm },
  title: { ...typography.cardHeading, color: light.text },
  row: { gap: GAP },
  tiles: { flexDirection: 'row', gap: GAP },
  // Flat: one pastel face, no edge, no lip, no shadow, the 32 corner; 20 in at the sides and 16 above and
  // below, 12 between its parts. Wide rather than tall.
  tile: {
    width: TILE_W,
    minHeight: TILE_HEIGHT,
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
  },
  // The logo and the star, then the name block 8 under them.
  head: { gap: spacing.xs },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  name: { gap: spacing.xxs },
  // Neutral inks on every face: the ticker and price in the primary ink (11.4:1 or more), the volume in
  // the secondary (5.3:1 or more).
  ticker: { ...typography.tileTicker, color: colors.textPrimary },
  caption: { ...typography.tileCaption, color: colors.textSecondary },
  figures: { gap: dp(2) },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  price: { ...typography.tilePrice, color: colors.textPrimary },
  // Gain 4.8:1 or more, loss 5.1:1 or more on every face, with ▲ / ▼ so it never relies on colour.
  change: typography.tileChip,
  changeBox: { flex: 1, minWidth: 0, alignSelf: 'center' },
  // The leverage in deep orange, 6.1:1 or more on every face.
  leverage: { fontFamily: typography.tileChip.fontFamily, color: light.tileLeverage },
  // The open key: a round key in the face's deeper step with an arrow pointing up and out, as the ref does.
  key: { flexShrink: 0, width: KEY, height: KEY, alignItems: 'center', justifyContent: 'center', borderRadius: KEY / 2 },
  arrow: { transform: [{ rotate: '45deg' }] },
  // Flat white on the page, the tiles' 32 corner and height, across the whole content width.
  empty: {
    minHeight: TILE_HEIGHT,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  // The empty state's own padding, trimmed to sit centred in the card.
  emptyBody: { paddingTop: spacing.lg, paddingBottom: spacing.lg, paddingHorizontal: spacing.md },
});
