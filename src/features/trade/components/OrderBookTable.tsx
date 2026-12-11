import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { RollingText } from '@/components/motion/RollingText';
import {
  amountFromBaseUnits,
  formatAmountWithCommas,
  formatCompactUsd,
  type Amount,
} from '@/domain/money/amount';
import { MoveArrow, useTickDirection } from '@/features/trade/components/bookSignals';
import { colors, interfaceType, motion, spacing } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

export type OrderBookLevelView = {
  readonly price: Amount;
  readonly amount: Amount;
  readonly notional: Amount;
  readonly orderCount: number;
};
export type OrderBookView = {
  readonly bids: readonly OrderBookLevelView[];
  readonly asks: readonly OrderBookLevelView[];
  readonly publishedAtMs: number;
};
/**
 * How much width the ladder has. `split` is a half-width column, where the size of a single level is
 * dropped (its depth bar already shows it in proportion); `full` is the order book screen.
 */
export type OrderBookWidth = 'full' | 'split';

/**
 * Fixed row metrics. Every row is always mounted (a level the book has not sent shows a dash), so the
 * ladder has one height from the first frame, loaded or not, and never moves as the book updates.
 */
const ROW_HEIGHT = dp(32);
const HEADER_HEIGHT = dp(32);
const BALANCE_HEIGHT = dp(44);
const SPREAD_HEIGHT = dp(60);
/** Shared with the rest of the screen: a figure the venue has not sent. */
const UNAVAILABLE = '—';
const FLASH = { in: 90, out: 520 } as const;
/**
 * Every cell is one capped line in a fixed-height row. The book updates many times a second, so cells
 * are plain text with `minWidth: 0` rather than a measured fit, which would add a layout pass per tick.
 */
const TEXT_CAP = textCap(1.15);

export function orderBookTableHeight(depth: number): number {
  return BALANCE_HEIGHT + HEADER_HEIGHT + depth * 2 * ROW_HEIGHT + SPREAD_HEIGHT;
}

/**
 * The live ladder: who holds the book (bids against asks, as shares), then the asks descending
 * into a spread band that carries the mid price, then the bids.
 *
 * Read for clarity: prices lead in their side's ink and a semibold weight, sizes and totals follow in
 * tabular figures, and each row's depth bar shows its running total against the deepest on screen. It
 * feels alive without moving: a level whose size or price changes flashes its side's tint and fades,
 * bars glide to their new depth on a spring, and the mid price rolls digit by digit in the colour of its
 * last move. All of it is opacity and transform on the UI thread; no row ever changes height.
 */
export function OrderBookTable({
  book,
  depth,
  width,
}: {
  readonly book: OrderBookView | null;
  readonly depth: number;
  readonly width: OrderBookWidth;
}) {
  // Totals and the bar scale are over the visible rows, so the longest bar is the last row on screen.
  const asks = cumulativeRows(book?.asks.slice(0, depth) ?? [], depth);
  const bids = cumulativeRows(book?.bids.slice(0, depth) ?? [], depth);
  const maximum = [asks.at(-1)?.total?.baseUnits ?? 0n, bids.at(-1)?.total?.baseUnits ?? 0n]
    .reduce((largest, value) => (value > largest ? value : largest), 1n);
  return (
    <View style={styles.table}>
      <BookBalance book={book} />
      <BookHeader width={width} />
      {[...asks].reverse().map((row, index) => (
        // By position, not price: a row keeps its place as the book moves, so its bar glides and its
        // figures change in place instead of the row remounting on every tick.
        <BookRow key={`ask:${index}`} maximum={maximum} row={row} side="ask" width={width} />
      ))}
      <SpreadBand book={book} />
      {bids.map((row, index) => (
        <BookRow key={`bid:${index}`} maximum={maximum} row={row} side="bid" width={width} />
      ))}
    </View>
  );
}

/** Bids against asks across the whole book, as whole percentages that always add up to a hundred; no bar. */
function BookBalance({ book }: { readonly book: OrderBookView | null }) {
  const bids = book === null ? 0n : totalLiquidity(book.bids);
  const asks = book === null ? 0n : totalLiquidity(book.asks);
  const total = bids + asks;
  const bidPercent = total === 0n ? null : Number(((bids * 1000n + total / 2n) / total + 5n) / 10n);
  return (
    <View
      accessible
      accessibilityLabel={bidPercent === null ? 'Book balance unavailable' : `Resting depth ${bidPercent}% bids, ${100 - bidPercent}% asks`}
      style={styles.balance}
    >
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.balanceText, styles.bidText]}>
        {bidPercent === null ? 'Bids —' : `Bids ${bidPercent}%`}
      </Text>
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.balanceText, styles.askText]}>
        {bidPercent === null ? '— Asks' : `${100 - bidPercent}% Asks`}
      </Text>
    </View>
  );
}

/** Column names, sentence case, over a hairline; the unit is stated once, in the panel's toolbar. */
function BookHeader({ width }: { readonly width: OrderBookWidth }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.headerRow}>
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.header, styles.priceCell]}>Price</Text>
      {width === 'full' ? <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.header, styles.sizeCell]}>Size</Text> : null}
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.header, styles.totalCell]}>Total</Text>
    </View>
  );
}

type LadderRow = { readonly level: OrderBookLevelView | null; readonly total: Amount | null };

function BookRow({ maximum, row, side, width }: {
  readonly maximum: bigint;
  readonly row: LadderRow;
  readonly side: 'bid' | 'ask';
  readonly width: OrderBookWidth;
}) {
  const reduceMotion = useReducedMotion();
  const { level, total } = row;
  const price = level === null ? UNAVAILABLE : formatAmountWithCommas(level.price);
  const cumulative = total === null ? UNAVAILABLE : formatBookUsd(total);
  // A changed level (a new size at this rung, or a new price arriving here) flashes its side's tint.
  const flash = useSharedValue(0);
  const signature = level === null ? '' : `${level.price.baseUnits}:${level.notional.baseUnits}`;
  // The last signature lives in a ref, so a flash costs no extra render on a busy feed.
  const seen = useRef(signature);
  useEffect(() => {
    const before = seen.current;
    seen.current = signature;
    if (before === signature || before === '' || signature === '' || reduceMotion) return;
    flash.set(withSequence(withTiming(1, { duration: FLASH.in }), withTiming(0, { duration: FLASH.out })));
  }, [flash, reduceMotion, signature]);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.get() }));
  return (
    <View
      accessible
      accessibilityLabel={level === null ? `${side === 'bid' ? 'Bid' : 'Ask'} level unavailable`
        : `${side === 'bid' ? 'Bid' : 'Ask'} ${price} USD, ${cumulative} USD cumulative`}
      style={styles.row}
    >
      <ShareBar
        origin="right"
        share={total === null ? 0 : depthShare(total.baseUnits, maximum)}
        style={[styles.depthBar, side === 'bid' ? styles.bidBar : styles.askBar]}
      />
      <Animated.View pointerEvents="none" style={[styles.flash, side === 'bid' ? styles.bidBar : styles.askBar, flashStyle]} />
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.price, styles.priceCell, level !== null && (side === 'bid' ? styles.bidText : styles.askText)]}>
        {price}
      </Text>
      {width === 'full' ? (
        <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.cell, styles.sizeCell]}>
          {level === null ? UNAVAILABLE : formatBookUsd(level.notional)}
        </Text>
      ) : null}
      <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={[styles.cell, styles.totalCell, styles.totalText]}>{cumulative}</Text>
    </View>
  );
}

/**
 * The gap between the sides, as a band across the card: the mid price leading (rolling, in the colour
 * of its last move, with an arrow so the colour is never the only sign), the spread at the other end.
 */
function SpreadBand({ book }: { readonly book: OrderBookView | null }) {
  const bid = book?.bids[0]?.price;
  const ask = book?.asks[0]?.price;
  const live = bid !== undefined && ask !== undefined && ask.baseUnits > bid.baseUnits;
  const midUnits = live ? (bid.baseUnits + ask.baseUnits) / 2n : null;
  const direction = useTickDirection(midUnits);
  const mid = live && midUnits !== null ? formatAmountWithCommas(amountFromBaseUnits(midUnits, bid.decimals)) : UNAVAILABLE;
  const spread = live ? formatAmountWithCommas(amountFromBaseUnits(ask.baseUnits - bid.baseUnits, ask.decimals)) : UNAVAILABLE;
  const percent = book === null ? null : spreadPercent(book);
  return (
    <View
      accessible
      accessibilityLabel={`Mid price ${mid} USD${direction === null ? '' : `, ${direction}`}. Spread ${spread} USD${percent === null ? '' : `, ${percent}`}`}
      style={styles.spreadBand}
    >
      <View style={styles.spreadSide}>
        <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={styles.bandLabel}>Mid price</Text>
        <View style={styles.midLine}>
          <MoveArrow direction={direction} />
          <RollingText
            style={[styles.mid, direction === 'up' && styles.bidText, direction === 'down' && styles.askText]}
            text={mid}
          />
        </View>
      </View>
      <View style={[styles.spreadSide, styles.spreadEnd]}>
        <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={styles.bandLabel}>Spread</Text>
        <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={styles.spreadValue}>{percent === null ? spread : `${spread} · ${percent}`}</Text>
      </View>
    </View>
  );
}

/** A full-width fill scaled to its share from one edge, on the book's spring; set in place under reduced motion. */
function ShareBar({ origin, share, style }: {
  readonly origin: 'left' | 'right';
  readonly share: number;
  readonly style: object;
}) {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(reduceMotion ? share : 0);
  useEffect(() => {
    scale.set(reduceMotion ? share : withSpring(share, motion.orderBook.glide));
  }, [reduceMotion, scale, share]);
  const animated = useAnimatedStyle(() => ({ transform: [{ scaleX: scale.get() }] }));
  return <Animated.View pointerEvents="none" style={[style, { transformOrigin: origin }, animated]} />;
}

function cumulativeRows(levels: readonly OrderBookLevelView[], depth: number): LadderRow[] {
  let total = 0n;
  return Array.from({ length: depth }, (_, index) => {
    const level = levels[index];
    if (level === undefined) return { level: null, total: null };
    total += level.notional.baseUnits;
    return { level, total: amountFromBaseUnits(total, level.notional.decimals) };
  });
}

/** Notional compacted: `63.5K`, `1.48M`, the figures a trader compares between rows. */
function formatBookUsd(value: Amount): string {
  return formatCompactUsd(value).replace('$', '');
}

function totalLiquidity(levels: readonly OrderBookLevelView[]): bigint {
  return levels.reduce((total, level) => total + level.notional.baseUnits, 0n);
}

function spreadPercent(book: OrderBookView): string | null {
  const bid = book.bids[0]?.price.baseUnits;
  const ask = book.asks[0]?.price.baseUnits;
  if (bid === undefined || ask === undefined || ask <= bid) return null;
  const midTwice = ask + bid;
  const tenThousandths = ((ask - bid) * 2_000_000n + midTwice / 2n) / midTwice;
  const digits = tenThousandths.toString().padStart(5, '0');
  return `${digits.slice(0, -4)}.${digits.slice(-4)}%`;
}

function depthShare(value: bigint, maximum: bigint): number {
  return Number((value * 1000n) / maximum) / 1000;
}

const styles = StyleSheet.create({
  table: { overflow: 'hidden' },
  balance: { height: BALANCE_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md },
  balanceText: { ...interfaceType.figureStrong, flexShrink: 1, minWidth: 0 },
  headerRow: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  // 4.8:1 on the card.
  header: { ...interfaceType.caption, color: colors.textMuted },
  row: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.md },
  // Full height and flush to the trailing edge, so consecutive levels read as one depth shape. The
  // stronger tints, so the shape holds its own on the light card.
  depthBar: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  flash: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  bidBar: { backgroundColor: colors.depthBidStrong },
  askBar: { backgroundColor: colors.depthAskStrong },
  // The price leads: semibold, in its side's ink (4.9:1 green, 5.8:1 red on the card, a little less
  // over its own tint). Size in the primary ink, the running total a step quieter (5.9:1).
  price: { ...interfaceType.figureStrong, color: colors.textPrimary },
  cell: { ...interfaceType.figureCaption, color: colors.textPrimary },
  totalText: { color: colors.textSecondary },
  bidText: { color: colors.positive },
  askText: { color: colors.negative },
  // Price takes the larger share: it is the widest figure, six figures and a decimal on a large cap.
  priceCell: { flexGrow: 11, flexShrink: 1, flexBasis: 0, minWidth: 0, textAlign: 'left' },
  sizeCell: { flexGrow: 9, flexShrink: 1, flexBasis: 0, minWidth: 0, textAlign: 'right' },
  totalCell: { flexGrow: 9, flexShrink: 1, flexBasis: 0, minWidth: 0, textAlign: 'right' },
  // A raised grey band across the card between the sides.
  spreadBand: {
    height: SPREAD_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.surfaceElevated,
  },
  spreadSide: { flexShrink: 1, minWidth: 0, gap: dp(2) },
  spreadEnd: { alignItems: 'flex-end' },
  // 5.3:1 on the band.
  bandLabel: { ...interfaceType.caption, color: colors.textSecondary },
  midLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  mid: { ...interfaceType.figureLead, color: colors.textPrimary },
  spreadValue: { ...interfaceType.figureStrong, color: colors.textPrimary },
});
