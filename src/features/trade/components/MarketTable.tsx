import { memo } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, { Easing, FadeInDown, useReducedMotion } from 'react-native-reanimated';

import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { formatCompactUsd, formatPerpPrice, type Amount } from '@/domain/money/amount';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/** Printed where the venue has not published a usable value; always in the muted tone. */
const UNAVAILABLE = '--.--';
const LOGO_SIZE = dp(40);
/** A card is 72 tall: two lines (ticker and price, volume and move) beside a 40 logo, 12 padding. */
const ROW_HEIGHT = dp(72);
const CARD_PADDING = spacing.sm; // 12
const CARD_INSET = spacing.xl - CARD_PADDING; // 12, so content lands on the 24 screen gutter
const CARD_RADIUS = radii.lg; // 24, a surface on the screen
/** The table is one line per cell, and follows the reader's text size up to here so prices never cut. */
const MAX_TEXT_SCALE = 1.15;
const FAVORITE_ICON = dp(14);
/** Rows that rise in on first paint; anything further down is off screen and simply appears. */
const ENTRANCE_ROWS = 10;

/** Markets that have already played their entrance this session, so scrolling back never replays it. */
const entered = new Set<string>();

export type MarketTableEntry = {
  readonly detailText: string;
  readonly market: {
    readonly baseAsset: string;
    readonly displayName: string;
    readonly iconUrl: string;
    readonly maxLeverage: number;
    readonly venueRef: string;
  };
  readonly venue: {
    readonly change24hBps: number | null;
    readonly openInterest: Amount | null;
    readonly price: Amount;
    readonly priceStale: boolean;
    readonly volume24h: Amount | null;
  } | null;
};

/** `compact` takes the narrow gutter; `index` staggers the first screenful's entrance. */
type RowPlace = {
  readonly compact: boolean;
  /**
   * The card's distance from the screen's sides: the screen's own content gutter, so the cards share one
   * edge with its title, search, and filters. Without it, the cards sit a fixed 12 in.
   */
  readonly gutter?: number | undefined;
  /** Accepted for callers that pass a list position; each market is its own card either way. */
  readonly first?: boolean;
  readonly last?: boolean;
  readonly index: number;
};

/**
 * A row's geometry with every cell shimmering, for the wait before the venue's first answer. Same
 * paddings and type roles as the real row, so the list does not move when rows replace it.
 */
export function MarketTableSkeletonRow({ compact, gutter }: Omit<RowPlace, 'index'>) {
  return (
    <View style={[styles.card, compact && styles.cardCompact, gutter === undefined ? null : { marginHorizontal: gutter }]}>
      <Skeleton height={LOGO_SIZE} radius={radii.pill} width={LOGO_SIZE} />
      <View style={styles.body}>
        <View style={styles.line}>
          <SkeletonText role="label" width={dp(72)} />
          <SkeletonText align="right" role="label" width={dp(72)} />
        </View>
        <View style={styles.line}>
          <SkeletonText role="label" width={dp(84)} />
          <SkeletonText align="right" role="caption" width={dp(56)} />
        </View>
      </View>
    </View>
  );
}

type MarketTableRowProps = RowPlace & {
  readonly entry: MarketTableEntry;
  readonly favorite: boolean;
  /** Long press: add to or remove from favourites. Shared by every row, like `onSelect`. */
  readonly onFavorite: (venueRef: string, symbol: string) => void;
  /** Takes the venue reference, so every row shares one function and the memo holds. */
  readonly onSelect: (venueRef: string) => void;
};

/**
 * One market row, memoized on what it draws: the catalog entry, its venue snapshot, and its place
 * in the card. A price message re-renders only the rows whose snapshot changed.
 */
export const MarketTableRow = memo(
  MarketRow,
  (previous, next) => previous.onSelect === next.onSelect
    && previous.onFavorite === next.onFavorite
    && previous.favorite === next.favorite
    && previous.compact === next.compact
    && previous.gutter === next.gutter
    && previous.entry.market === next.entry.market
    && previous.entry.venue === next.entry.venue,
);

/**
 * One market as its own card: its logo (plated only when drawn in light colours), ticker with its
 * leverage chip, price beside it; the 24h volume with the 24h move beside it. Open interest and
 * funding live on the market's own screen (and in the row's spoken label), not in the list. The move carries its sign, so direction never rests on colour alone. The first screenful
 * rises in once, staggered, the first time the list appears; everything after that is still.
 */
function MarketRow({ compact, entry, favorite, gutter, index, onFavorite, onSelect }: MarketTableRowProps) {
  const reduceMotion = useReducedMotion();
  const { market, venue } = entry;
  const price = venue !== null && !venue.priceStale ? venue.price : null;
  const change = price === null ? null : venue?.change24hBps ?? null;
  const volume = venue?.volume24h ?? null;
  const pending = venue === null;

  const priceText = price === null ? UNAVAILABLE : formatPerpPrice(price);
  const changeText = change === null ? UNAVAILABLE : formatChange(change);
  const statsText = `Vol ${volume === null ? UNAVAILABLE : formatCompactUsd(volume)}`;

  const playEntrance = !reduceMotion && index < ENTRANCE_ROWS && !entered.has(market.venueRef);
  entered.add(market.venueRef);

  return (
    <Animated.View
      {...(playEntrance
        ? {
            entering: FadeInDown.duration(motion.marketRow.durationMs)
              .delay(index * motion.marketRow.staggerMs)
              .easing(Easing.out(Easing.cubic))
              .withInitialValues({ opacity: 0, transform: [{ translateY: motion.marketRow.travel }] }),
          }
        : null)}
    >
      <Pressable
        accessible
        accessibilityHint="Opens market details and trade controls"
        accessibilityLabel={[
          `${market.baseAsset} perpetual, ${market.displayName}`,
          `up to ${market.maxLeverage} times leverage`,
          `price ${spoken(priceText)}`,
          `24 hour change ${spoken(changeText)}`,
          entry.detailText,
        ].join('. ')}
        accessibilityActions={[{ name: 'longpress', label: favorite ? 'Remove from favorites' : 'Add to favorites' }]}
        accessibilityRole="button"
        delayLongPress={350}
        onAccessibilityAction={() => onFavorite(market.venueRef, market.baseAsset)}
        onLongPress={() => onFavorite(market.venueRef, market.baseAsset)}
        onPress={() => onSelect(market.venueRef)}
        style={({ pressed }) => [
          styles.card, compact && styles.cardCompact, gutter === undefined ? null : { marginHorizontal: gutter }, pressed && styles.pressed,
        ]}
      >
        <MarketLogo size={LOGO_SIZE} symbol={market.baseAsset} url={market.iconUrl} />
        {/* Two lines, each split left and right, so every figure sits level with what it
            qualifies: the price beside the ticker, the move beside the volume line. */}
        <View style={styles.body}>
          <View style={styles.line}>
            <View style={styles.tickerLine}>
              <TableText style={styles.symbol}>{market.baseAsset}</TableText>
              <View style={styles.leverage}>
                <TableText style={styles.leverageText}>{`${market.maxLeverage}×`}</TableText>
              </View>
              {favorite ? (
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Icon3D name="star" size={FAVORITE_ICON} />
                </View>
              ) : null}
            </View>
            {pending ? (
              <SkeletonText align="right" role="label" width={dp(72)} />
            ) : price === null ? (
              <TableText style={[styles.price, styles.absent]}>{UNAVAILABLE}</TableText>
            ) : (
              <RollingText style={styles.price} text={priceText} />
            )}
          </View>
          <View style={styles.line}>
            {pending ? (
              <>
                <SkeletonText role="label" width={dp(84)} />
                <SkeletonText align="right" role="caption" width={dp(56)} />
              </>
            ) : (
              <>
                <TableText style={[styles.stats, styles.shrink]}>{statsText}</TableText>
                <TableText style={[styles.changeText, changeInk(change)]}>{changeText}</TableText>
              </>
            )}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** A screen reader would spell the placeholder out, so the label says the value is missing. */
function spoken(text: string): string {
  return text === UNAVAILABLE ? 'not reported' : text;
}

/** Every string in a row is one capped line, so no cell can wrap and grow a row. */
function TableText({ style, children }: { readonly style: StyleProp<TextStyle>; readonly children: string }) {
  return (
    <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={style}>
      {children}
    </Text>
  );
}

/** Up green, down red, flat grey: the only colour in a row, so the move is what the eye finds. */
function changeInk(basisPoints: number | null) {
  if (basisPoints === null || basisPoints === 0) return styles.flatInk;
  return basisPoints < 0 ? styles.downInk : styles.upInk;
}

/** A signed basis-point move as a percentage; the sign carries the direction on its own. */
function formatChange(basisPoints: number): string {
  const absolute = Math.abs(basisPoints);
  const sign = basisPoints >= 0 ? '+' : '−';
  const whole = Math.floor(absolute / 100);
  const fraction = (absolute % 100).toString().padStart(2, '0');
  return `${sign}${whole}.${fraction}%`;
}

const styles = StyleSheet.create({
  // Each market is its own card: white on the page with a hairline edge, 8 apart, never joined into
  // one list. Inset 12 from the screen with 12 of padding, so the content lands on the 24 gutter of
  // the title and search. Radius 32 = the logo's 20 + the 12 of padding (concentric at the logo).
  card: {
    minHeight: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: CARD_INSET,
    marginBottom: spacing.xs,
    padding: CARD_PADDING,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  cardCompact: { marginHorizontal: layout.screenPaddingCompact - CARD_PADDING },
  // Violet9 at 12% over the white card (#F0E9FD).
  pressed: { backgroundColor: light.chipPressedFill },
  body: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // Live rows stay plain capped lines (no measured fit per price message); a shrinking cell needs
  // `minWidth: 0` so it gives way inside the row instead of pushing its neighbour out.
  shrink: { flexShrink: 1, minWidth: 0 },
  tickerLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1, minWidth: 0 },
  // 16.86:1 on the card. A ticker is open-ended, so it is the one cell that may end in an ellipsis.
  symbol: { ...typography.rowLabel, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  // The selected state layer over the card (violet9 at 12% over white) with violet11 (5.61:1).
  leverage: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs - dp(2),
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: light.chipPressedFill,
  },
  leverageText: { ...typography.eyebrow, letterSpacing: 0, color: light.link },
  // The 24h volume, semibold in the secondary ink: 7.55:1 on the card.
  stats: { ...typography.label, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  price: {
    ...typography.rowLabel,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  absent: { color: colors.textMuted },
  // The move, semibold in its colour (up 5.64:1, down 5.80:1, flat 7.55:1 on the card).
  changeText: { ...typography.label, flexShrink: 0, fontVariant: ['tabular-nums'], textAlign: 'right' },
  flatInk: { color: colors.textSecondary },
  upInk: { color: colors.positive },
  downInk: { color: colors.negative },
});
