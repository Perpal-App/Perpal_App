import { useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { RollingText } from '@/components/motion/RollingText';
import { FitText } from '@/components/ui/FitText';
import { amountFromBaseUnits, formatCompactTokenPrice, formatCompactUsd, type Amount } from '@/domain/money/amount';
import { BalanceRope, MoveArrow, useTickDirection, type TickDirection } from '@/features/trade/components/bookSignals';
import { DEPTH_CELLS, MarketDepthGraph } from '@/features/trade/components/MarketDepthGraph';
import { marketCardStyle, MarketStatsList } from '@/features/trade/components/MarketStatsList';
import { usePhoenixPublicMarket } from '@/features/trade/hooks/usePhoenixPublicMarket';
import {
  isPhoenixPriceTimestampCurrent,
  type PhoenixFundingSchedule,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import type { PhoenixOrderBook, PhoenixOrderBookLevel } from '@/integrations/perps/phoenix/phoenixPublicMarket';
import { colors, motion, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const DEPTH_BPS = 10n;
const LABEL_CAP = textCap(1.15);
const DEPTH_PERCENT = (Number(DEPTH_BPS) / 100).toFixed(2);
/** The centre column's width in both rows, so the mid price and the spread share one centre line. */
const CENTRE_WIDTH = dp(112);
/**
 * The summary re-renders at most once a second: eight rolling figures and the depth graph redrawn five
 * times a second kept the UI thread busy for the whole visit, which is what made this screen lag.
 */
const SUMMARY_FLUSH_MS = 1_000;


/**
 * The market's live pulse, under the chart: who holds the book (a tug of war between bids and asks,
 * with the mid price between them in the colour of its last move), the venue's four figures, and the
 * depth either side of the mid.
 *
 * Every part is live, so every part is built not to move: each row and the graph are always mounted at
 * a fixed height, figures are tabular, and a
 * feed that goes stale dims what it shows (opacity, on the UI thread) instead of swapping in a status
 * line. Shapes (the tug of war, the depth steps) glide on one critically damped spring.
 */
export function PhoenixMarketOverview({
  apiOrigin,
  fundingSchedule,
  snapshot,
  symbol,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  readonly fundingSchedule: PhoenixFundingSchedule | undefined;
  readonly snapshot: PhoenixMarketSnapshot | null;
  readonly symbol: string;
  readonly wsOrigin: string;
}) {
  const market = usePhoenixPublicMarket(apiOrigin, wsOrigin, symbol, SUMMARY_FLUSH_MS);
  const book = market.book?.symbol === symbol && isPhoenixPriceTimestampCurrent(market.book.publishedAtMs)
    ? market.book : null;
  const quote = useMemo(() => (book === null ? null : summarizeBook(book)), [book]);
  const direction = useTickDirection(quote?.mid.baseUnits ?? null);

  return (
    <View style={styles.section}>
      <TugOfWar bidPercent={quote?.bidPercent ?? null} direction={direction} mid={quote?.mid ?? null} />
      <MarketStatsList fundingSchedule={fundingSchedule} snapshot={snapshot} />
      <Stale active={quote === null}>
        <View style={[marketCardStyle, styles.depthCard]}>
          <View style={[styles.row, styles.inset]}>
            <Figure label="Bid" tone="bid" value={quote === null ? null : formatCompactTokenPrice(quote.bid)} />
            <Figure align="center" label="Spread" value={quote === null ? null : formatCompactTokenPrice(quote.spread)} />
            <Figure align="right" label="Ask" tone="ask" value={quote === null ? null : formatCompactTokenPrice(quote.ask)} />
          </View>
          {/* Edge to edge: the graph's fills and baseline meet the card's sides. */}
          <View style={styles.graphBlock}>
            <MarketDepthGraph asks={quote?.askCells ?? null} bids={quote?.bidCells ?? null} />
            <FitText maxFontSizeMultiplier={LABEL_CAP} minScale={0.8} style={styles.window}>{`Depth within ±${DEPTH_PERCENT}% of mid`}</FitText>
          </View>
          <View style={[styles.row, styles.inset, styles.divided]}>
            <Figure label="Bid depth" value={quote === null ? null : formatCompactUsd(quote.bidValue)} />
            <Figure align="right" label="Ask depth" value={quote === null ? null : formatCompactUsd(quote.askValue)} />
          </View>
        </View>
      </Stale>
    </View>
  );
}

/**
 * Bids against asks, as a tug of war: the asks fill the rope, the bids' share pulls across it from the
 * left with a white knob where they meet. Between the two shares sits the mid price, green after a
 * rise and red after a fall, with an arrow saying which (never colour alone). Before the first book
 * the rope rests at the middle, dimmed.
 */
function TugOfWar({ bidPercent, direction, mid }: {
  readonly bidPercent: number | null;
  readonly direction: TickDirection;
  readonly mid: Amount | null;
}) {
  const midText = mid === null ? null : formatCompactTokenPrice(mid);
  return (
    <Stale active={bidPercent === null}>
      <View
        accessible
        accessibilityLabel={bidPercent === null
          ? 'Book balance unavailable'
          : `Bids ${bidPercent}%, asks ${100 - bidPercent}%, mid price ${midText ?? 'unavailable'}${direction === null ? '' : `, ${direction}`}`}
        style={styles.tug}
      >
        <View style={styles.row}>
          <Figure label="Bids" tone="bid" value={bidPercent === null ? null : `${bidPercent}%`} />
          <View style={styles.centre}>
            <FitText maxFontSizeMultiplier={LABEL_CAP} minScale={0.8} style={[styles.label, styles.alignCenter]}>Mid price</FitText>
            <View style={styles.midLine}>
              <MoveArrow direction={direction} />
              <RollingText
                style={[styles.value, direction === 'up' && styles.bid, direction === 'down' && styles.ask]}
                text={midText ?? '—'}
              />
            </View>
          </View>
          <Figure align="right" label="Asks" tone="ask" value={bidPercent === null ? null : `${100 - bidPercent}%`} />
        </View>
        <BalanceRope share={bidPercent === null ? null : bidPercent / 100} />
      </View>
    </Stale>
  );
}

/** Dims what a stale feed is showing, on the UI thread, without changing a single dimension. */
function Stale({ active, children }: { readonly active: boolean; readonly children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const dim = useSharedValue(active ? 0.45 : 1);
  useEffect(() => {
    dim.set(reduceMotion ? (active ? 0.45 : 1) : withTiming(active ? 0.45 : 1, { duration: motion.chart.fadeInMs }));
  }, [active, dim, reduceMotion]);
  const style = useAnimatedStyle(() => ({ opacity: dim.get() }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** A label over a live figure that rolls digit by digit as it changes, on one line in tabular digits. */
function Figure({ align = 'left', label, tone, value }: {
  readonly align?: 'left' | 'center' | 'right';
  readonly label: string;
  readonly tone?: 'bid' | 'ask';
  readonly value: string | null;
}) {
  const alignItems = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value ?? 'unavailable'}`}
      style={[align === 'center' ? styles.centre : styles.figure, { alignItems }]}
    >
      {/* The label is fixed copy, so the fit measures once; the live figure keeps its rolling renderer. */}
      <FitText
        maxFontSizeMultiplier={LABEL_CAP}
        minScale={0.8}
        style={[styles.label, align === 'right' && styles.alignRight, align === 'center' && styles.alignCenter]}
      >
        {label}
      </FitText>
      <RollingText
        anchor={align === 'right' ? 'right' : 'left'}
        style={[styles.value, value !== null && tone === 'bid' && styles.bid, value !== null && tone === 'ask' && styles.ask]}
        text={value ?? '—'}
      />
    </View>
  );
}

function summarizeBook(book: PhoenixOrderBook) {
  const bid = book.bids[0]?.price;
  const ask = book.asks[0]?.price;
  if (bid === undefined || ask === undefined || ask.baseUnits < bid.baseUnits) return null;
  const twiceMid = bid.baseUnits + ask.baseUnits;
  const window = twiceMid * DEPTH_BPS;
  const bids = depthCells(book.bids, twiceMid, window);
  const asks = depthCells(book.asks, twiceMid, window);
  const total = bids.total + asks.total;
  const max = bids.total > asks.total ? bids.total : asks.total;
  return {
    bid,
    ask,
    mid: amountFromBaseUnits(twiceMid / 2n, bid.decimals),
    spread: amountFromBaseUnits(ask.baseUnits - bid.baseUnits, bid.decimals),
    bidValue: amountFromBaseUnits(bids.total, bid.decimals),
    askValue: amountFromBaseUnits(asks.total, ask.decimals),
    bidCells: share(bids.cells, max),
    askCells: share(asks.cells, max),
    bidPercent: total === 0n ? null : Number((bids.total * 100n + total / 2n) / total),
  };
}

/**
 * One side's resting notional, accumulated onto `DEPTH_CELLS` equal steps out from the mid to the
 * window's edge: the fixed grid that lets consecutive books morph into each other.
 */
function depthCells(rows: readonly PhoenixOrderBookLevel[], twiceMid: bigint, window: bigint) {
  const cells: bigint[] = Array.from({ length: DEPTH_CELLS }, () => 0n);
  let total = 0n;
  for (const { price, notional } of rows) {
    const offset = price.baseUnits * 2n - twiceMid;
    const distance = (offset < 0n ? -offset : offset) * 10_000n;
    if (distance > window) break;
    total += notional.baseUnits;
    const cell = window === 0n ? 0 : Math.min(DEPTH_CELLS - 1, Number((distance * BigInt(DEPTH_CELLS)) / window));
    cells[cell] = (cells[cell] ?? 0n) + notional.baseUnits;
  }
  let running = 0n;
  return { cells: cells.map((value) => (running += value)), total };
}

function share(cells: readonly bigint[], max: bigint): readonly number[] {
  return cells.map((value) => (max === 0n ? 0 : Number((value * 1000n) / max) / 1000));
}

const styles = StyleSheet.create({
  section: { gap: spacing.md, paddingVertical: spacing.sm },
  tug: { gap: spacing.xs, paddingHorizontal: spacing.xs },
  // The card runs its content to its own edges; rows take the card's inset themselves.
  depthCard: { gap: spacing.md, paddingHorizontal: 0, paddingVertical: spacing.md },
  inset: { paddingHorizontal: spacing.md },
  graphBlock: { gap: spacing.xs },
  divided: { paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  figure: { flex: 1, minWidth: 0 },
  centre: { width: CENTRE_WIDTH, alignItems: 'center' },
  midLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  midValue: { flexShrink: 1, textAlign: 'center' },
  // 5.9:1 on the page and the card.
  label: { ...typography.caption, color: colors.textSecondary },
  // A fitted label fills its column, so it takes the column's alignment as text alignment.
  alignRight: { textAlign: 'right' },
  alignCenter: { textAlign: 'center' },
  // 16.8:1; bids and asks in the price inks (4.9:1 and 5.8:1). Tabular, one line.
  value: { ...typography.rowLabel, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  bid: { color: colors.positive },
  ask: { color: colors.negative },
  window: { ...typography.caption, textAlign: 'center', color: colors.textSecondary },
});
