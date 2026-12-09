import { useEffect, useMemo, useRef, useState } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  AnchoredMenu,
  anchorBelow,
  type MenuAnchor,
  type MenuOption,
} from '@/components/ui/AnchoredMenu';
import { ChevronDown } from '@/components/ui/ChevronDown';
import { FitText } from '@/components/ui/FitText';
import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import {
  OrderBookTable,
  type OrderBookWidth,
} from '@/features/trade/components/OrderBookTable';
import { marketCardStyle } from '@/features/trade/components/MarketStatsList';
import {
  usePhoenixPublicMarket,
  type PhoenixPublicMarketStatus,
} from '@/features/trade/hooks/usePhoenixPublicMarket';
import {
  aggregatePhoenixOrderBook,
  PHOENIX_BOOK_AGGREGATIONS,
  type PhoenixBookAggregation,
} from '@/integrations/perps/phoenix/phoenixPublicMarket';
import { isPhoenixPriceTimestampCurrent } from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

type AggregationId = `${PhoenixBookAggregation}`;

/**
 * Levels rendered per side, by how much room the panel has.
 *
 * A density choice and nothing else now. It used to be tuned against the order ticket's
 * height so the two columns would end level, which made it break every time the ticket
 * gained or lost a row; the grid stretches both panels to the taller of the two instead, so
 * the count is free to be about how much of the book is worth reading on a phone.
 */
const DEPTH: Record<OrderBookWidth, number> = { full: 12, split: 9 };

/** Width of the price-step menu, enough for the largest aggregated step. */
const STEP_MENU_WIDTH = dp(176);
/** The toolbar is one fixed-height row, so its text scale is capped. */
const TEXT_CAP = textCap(1.15);

/**
 * Phoenix's order book: a toolbar (the title, the price step to group by, the unit) over the live
 * ladder. On its own screen (`layout="page"`) it runs the full width with the title in the toolbar; as
 * a panel it sits in the market's subtle card. No footer line: a feed that is not live dims the ladder
 * and says why to screen readers, so nothing appears, disappears or moves.
 */
export function PhoenixDepthPanel({
  apiOrigin,
  layout = 'card',
  showTitle = true,
  symbol,
  tickSize,
  variant = 'full',
  wsOrigin,
}: {
  readonly apiOrigin: string;
  /**
   * `page` is the order book's own screen: no card, the ladder runs the full width of the screen, and
   * the screen's title sits in the toolbar beside the price step.
   */
  readonly layout?: 'card' | 'page';
  /** Off where something above already names it. */
  readonly showTitle?: boolean;
  readonly symbol: string;
  readonly tickSize: string;
  readonly variant?: OrderBookWidth;
  readonly wsOrigin: string;
}) {
  const [aggregation, setAggregation] = useState<PhoenixBookAggregation>(1);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const anchorRef = useRef<View>(null);
  const market = usePhoenixPublicMarket(apiOrigin, wsOrigin, symbol);
  const liveBook = market.book?.symbol === symbol && isPhoenixPriceTimestampCurrent(market.book.publishedAtMs)
    ? market.book : null;
  const book = useMemo(
    () => liveBook === null ? null : aggregatePhoenixOrderBook(liveBook, tickSize, aggregation),
    [liveBook, tickSize, aggregation],
  );
  const options = useMemo<readonly MenuOption<AggregationId>[]>(
    () => PHOENIX_BOOK_AGGREGATIONS.map((value) => ({
      id: String(value) as AggregationId,
      label: formatPriceStep(tickSize, value),
      detail: 'USD',
    })),
    [tickSize],
  );
  const selectedId = String(aggregation) as AggregationId;
  const selectedStep = options.find((option) => option.id === selectedId)?.label ?? tickSize;
  const depth = DEPTH[variant];

  const openMenu = () => {
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor(anchorBelow(x, y, width, height, STEP_MENU_WIDTH));
      setMenuOpen(true);
    });
  };

  const page = layout === 'page';
  // A feed that is not live dims the ladder (a fade, on the UI thread) rather than adding a line.
  const stale = book === null || market.status !== 'live';
  const status = stale ? statusLabel(market.status, book !== null) : null;
  const dim = useSharedValue(stale ? 0.5 : 1);
  useEffect(() => {
    dim.set(withTiming(stale ? 0.5 : 1, { duration: motion.chart.fadeInMs }));
  }, [dim, stale]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.get() }));
  return (
    <View style={page ? styles.page : [marketCardStyle, styles.card]}>
      {/* The toolbar: the price step to group by, and the unit, stated once for every column. One row
          at every width, so the controls never rearrange around the value they show. */}
      <View style={[styles.toolbar, page && styles.pageToolbar]}>
        {showTitle ? (
          <FitText
            accessibilityRole="header"
            containerStyle={styles.titleBox}
            maxFontSizeMultiplier={TEXT_CAP}
            minScale={0.8}
            style={page ? styles.pageTitle : styles.title}
          >
            Order book
          </FitText>
        ) : (
          <FitText containerStyle={styles.titleBox} maxFontSizeMultiplier={TEXT_CAP} minScale={0.8} style={styles.toolbarLabel}>
            Group by
          </FitText>
        )}
        <View style={styles.headerControls}>
          <View ref={anchorRef}>
            <Pressable
              accessibilityHint="Groups the book by a larger price step"
              accessibilityLabel={`Price step ${selectedStep} USD`}
              accessibilityRole="button"
              accessibilityState={{ expanded: menuOpen }}
              hitSlop={10}
              onPress={openMenu}
              style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}
            >
              <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={styles.stepValue}>{selectedStep}</Text>
              <ChevronDown size={dp(12)} />
            </Pressable>
          </View>
          <Text maxFontSizeMultiplier={TEXT_CAP} numberOfLines={1} style={styles.unit}>USD</Text>
        </View>
      </View>
      {/* Always the full ladder: before the first book, or while it is stale, the same rows hold
          dashes, so the card has one height from the first frame. */}
      <Animated.View accessibilityHint={status ?? undefined} style={dimStyle}>
        <OrderBookTable book={book} depth={depth} width={variant} />
      </Animated.View>
      <AnchoredMenu
        anchor={anchor}
        onClose={() => setMenuOpen(false)}
        onSelect={(next) => {
          setAggregation(Number(next) as PhoenixBookAggregation);
          setMenuOpen(false);
        }}
        options={options}
        selected={selectedId}
        title="Price step"
        visible={menuOpen}
      />
    </View>
  );
}

function formatPriceStep(tickSize: string, aggregation: PhoenixBookAggregation): string {
  const tick = parseAmount(tickSize, 10);
  return formatAmount(amountFromBaseUnits(tick.baseUnits * BigInt(aggregation), tick.decimals));
}

function statusLabel(status: PhoenixPublicMarketStatus, hasBook: boolean): string {
  if (status === 'reconnecting') return hasBook ? 'Reconnecting · showing the last book' : 'Reconnecting to Phoenix';
  if (status === 'error') return 'Retrying Phoenix depth';
  return 'Loading Phoenix depth';
}


const styles = StyleSheet.create({
  // The book's own card, the market screen's subtle card run edge to edge so the ladder's bars and
  // bands meet its sides; it clips them to its corners.
  card: { paddingHorizontal: 0, paddingVertical: 0, overflow: 'hidden' },
  toolbar: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  // The title takes what the controls leave; the step chip and its unit keep their whole width.
  titleBox: { flex: 1, alignSelf: 'center' },
  headerControls: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { ...typography.label, color: colors.textPrimary },
  // 5.9:1 on the card.
  toolbarLabel: { ...typography.caption, color: colors.textSecondary },
  unit: { ...typography.caption, color: colors.textMuted },
  // A raised chip on the card: the page grey, a hairline, the inner 10 corner.
  stepButton: {
    minHeight: dp(32),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingLeft: spacing.sm,
    paddingRight: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.sm,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  stepValue: { ...typography.label, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.72 },
  // The screen's own layout: straight on the page, the ladder edge to edge.
  page: {},
  pageToolbar: { minHeight: dp(48), borderBottomWidth: 0, paddingBottom: spacing.xs },
  // The screen title, in the toolbar's row; 16.8:1 on the page.
  pageTitle: { ...typography.cardHeading, color: colors.textPrimary, includeFontPadding: false },
});
