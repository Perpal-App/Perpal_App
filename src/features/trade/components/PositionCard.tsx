import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import {
  formatDetailedUsd,
  formatPerpPrice,
  formatSignedBpsPercent,
  formatSignedDetailedUsd,
  type Amount,
} from '@/domain/money/amount';
import { positionFigures, type LiquidationLevel } from '@/domain/portfolio/positionFigures';
import { BalloonFigure } from '@/components/ui/BalloonFigure';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import { useEditPhoenixProtection } from '@/features/trade/components/PhoenixProtectionHost';
import { PositionProtectionRow } from '@/features/trade/components/PositionProtectionRow';
import { formatPositionPrice, tickPlaces } from '@/features/trade/components/positionText';
import type { PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { colors, interfaceType, light, motion, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** Printed where a figure cannot be read or valued. */
const UNAVAILABLE = '--';
const MINUS = '\u2212';
const LOGO = dp(40);
const CHEVRON = dp(14);
/** The pump or dump arrow beside the return: a 3D object at the full size of its slot. */
const ARROW = dp(36);
/** The balloon figures: the return leads, the dollar figure a step down beside it. */
const RATE_SIZE = dp(32);
const PNL_SIZE = dp(19);
/** The raised edge under the card and under each tile, as on every raised button in the app. */
const CARD_LIP = dp(4);
const TILE_LIP = dp(2);
/** Takes the small Close key (32 + its lip) to a 44pt touch target. */
const CLOSE_HIT_SLOP = { top: 6, bottom: 6, left: 8, right: 8 } as const;
/** The one action a screen reader is offered on the title: the same open a tap on the card performs. */
const OPEN_ACTIONS = [{ name: 'activate' }] as const;

type Tone = 'muted' | 'negative' | 'plain' | 'positive';
/** Which way the trade stands: in profit, at a loss, or flat. The card's shade follows it. */
type Face = 'up' | 'down' | 'flat';

const { filterKey } = light;

const INK: Readonly<Record<Tone, string>> = {
  muted: colors.textMuted,
  negative: light.negative,
  plain: colors.textPrimary,
  positive: light.positive,
};

/** The side badge: the filter keys' green and red (ink 5.4:1). */
const KEY = { long: filterKey.green, short: filterKey.red } as const;

/** What the card knows about the position's market, from the live catalog. */
export type PositionMarket = {
  readonly iconUrl: string;
  /** The market's price step, which is the precision its prices are shown at. */
  readonly tickSize: string;
};

/**
 * One open position, valued live, closable in one tap, in the app's light gamified style.
 *
 * - Header: the market's logo and name, the side and leverage under it, and Close at the top right.
 * - The result: a 3D arrow (`pump` green, up and right; `dump` red, down and right), then the return on
 *   margin and the profit or loss in dollars as shiny 3D balloon figures (`BalloonFigure`) in the
 *   direction's colour, lit like the icons. Flat, they are plain figures.
 * - Four compact stats, two to a row: the collateral the position uses, where it was entered, where it is
 *   now, and where it would be liquidated.
 * - A clean white card raised on a grey lip, the way the raised buttons are, with the three stats on small
 *   grey tiles inside it. Colour is kept for the result alone. No tint, no gradient, no shadow.
 *
 * Motion is small and always about the data (Robinhood's ticker is the model): the balloon figures bounce
 * when they change (throttled), the Mark tile blinks green or red the way the price just moved, the arrow
 * nudges along its direction on each new figure, and when the trade turns the new arrow pops once. Transform
 * and opacity only, on the UI thread, still under reduce motion.
 *
 * Prices are shown at their market's tick. Close is checked against what the card shows: the same side
 * and size, or nothing is sent.
 */
export function PositionCard({
  closeDisabled,
  closing,
  editableProtection = true,
  leverage,
  market,
  onClose,
  onOpen,
  position,
  snapshot,
}: {
  /** Another close is under way, which holds this one back. */
  readonly closeDisabled: boolean;
  readonly closing: boolean;
  readonly editableProtection?: boolean;
  /** The multiple the position runs at, or `null` while it is not known. */
  readonly leverage: number | null;
  readonly market: PositionMarket | null;
  readonly onClose: () => void;
  /**
   * Opens the position's market. Given, the whole card is the way there (a tap anywhere but Close) and a
   * chevron after the name says so. Left out where the card already sits on a market.
   */
  readonly onOpen?: () => void;
  readonly position: PhoenixPosition;
  /** The live market for this position's instrument, or `null` until the feed has it. */
  readonly snapshot: PhoenixMarketSnapshot | null;
}) {
  const editProtection = useEditPhoenixProtection();
  const figures = positionFigures(position, snapshot?.price ?? null, leverage);
  const long = position.side === 'long';
  const pnl = figures === null ? null : figures.unrealizedPnl;
  const tone = amountTone(pnl);
  const face: Face = tone === 'positive' ? 'up' : tone === 'negative' ? 'down' : 'flat';
  const delayed = snapshot !== null && snapshot.priceStale;
  const places = market === null ? null : tickPlaces(market.tickSize);
  const rateBps = figures === null ? null : figures.roeBps ?? figures.pnlBps;
  const pnlText = pnl === null ? UNAVAILABLE : formatSignedDetailedUsd(pnl).replace('-', MINUS);
  const rateText = rateBps === null ? null : formatSignedBpsPercent(rateBps).replace('-', MINUS);
  // The arrow carries the direction, so the large figure goes without its sign.
  const rateFigure = rateText === null ? UNAVAILABLE : face === 'flat' ? rateText : rateText.replace(/^[+\u2212]/u, '');
  const liquidation = figures === null ? null : figures.liquidation;
  const side = long ? 'Long' : 'Short';
  const isolated = position.marginMode !== 'cross';
  const multiple = figures === null ? null : figures.leverage;
  const sideKey = long ? KEY.long : KEY.short;
  const mark = figures === null ? null : figures.mark;
  const positionLabel = isolated ? `Position ${position.subaccountIndex}` : 'Cross margin';
  const setup = `${side}, ${positionLabel}${multiple === null ? '' : `, ${multiple} times leverage`}`;
  // With somewhere to go, the name is the card's link for a screen reader: one element naming the position
  // and where it leads, activated like a button. Touch needs none of this; the card itself takes the tap.
  const link = onOpen === undefined ? {} : {
    accessibilityActions: OPEN_ACTIONS,
    accessibilityHint: `Opens the ${position.symbol} market`,
    accessibilityLabel: `${position.symbol}, ${setup}`,
    accessibilityRole: 'link' as const,
    accessible: true,
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'activate') onOpen();
    },
  };

  const card = (
    <View style={styles.card}>
      <View style={styles.header}>
        <View {...link} style={styles.identity}>
          <MarketLogo size={LOGO} symbol={position.symbol} url={market?.iconUrl ?? ''} />
          <View style={styles.name}>
            <View style={styles.symbolLine}>
              <Text accessibilityRole="header" style={styles.symbol}>{position.symbol}</Text>
              {onOpen === undefined ? null : (
                <Ionicons color={colors.textMuted} name="chevron-forward" size={CHEVRON} />
              )}
            </View>
            <View accessibilityLabel={setup} accessible style={styles.setupLine}>
              <View style={[styles.badge, { backgroundColor: sideKey.fill }]}>
                <Text style={[styles.badgeLabel, { color: sideKey.ink }]}>{isolated ? `${side} · Isolated` : side}</Text>
              </View>
              <Text style={styles.multiple}>{multiple === null ? UNAVAILABLE : `${multiple}×`}</Text>
              {isolated ? <Text style={styles.multiple}>{positionLabel}</Text> : null}
            </View>
          </View>
        </View>
        <ChunkyButton
          accessibilityHint="Closes the whole position at market, reduce-only"
          accessibilityLabel={`Close ${position.symbol} ${position.side}, ${positionLabel}`}
          disabled={closeDisabled && !closing}
          hitSlop={CLOSE_HIT_SLOP}
          label="Close"
          loading={closing}
          onPress={onClose}
          size="small"
          variant="red"
        />
      </View>

      <View
        accessibilityLabel={`Unrealized profit and loss${delayed ? ', delayed' : ''}: ${pnlText}${
          rateText === null ? '' : `, ${rateText}${figures?.roeBps === null ? '' : ' on margin'}`
        }`}
        accessible
        style={styles.result}
      >
        {face === 'flat' ? (
          <>
            <RollingText style={[styles.rate, { color: INK[tone] }]} text={rateFigure} />
            <View style={styles.spacer} />
            <RollingText style={[styles.pnl, { color: INK[tone] }]} text={pnlText} />
          </>
        ) : (
          <>
            <DirectionArrow face={face} pulse={rateFigure} />
            <BalloonFigure size={RATE_SIZE} text={rateFigure} tone={face} />
            <View style={styles.spacer} />
            {/* A delayed feed: the dollar figure steps back to plain grey until the price is current. */}
            {delayed ? (
              <RollingText style={[styles.pnl, { color: colors.textMuted }]} text={pnlText} />
            ) : (
              <BalloonFigure size={PNL_SIZE} text={pnlText} tone={face} />
            )}
          </>
        )}
      </View>

      {/* Two rows of two: what the trade put up and where it was entered, then where it is now and where
          it would be liquidated. Each value gets half the card, so long prices never squeeze. */}
      <View style={styles.tiles}>
        <View style={styles.tileRow}>
          <Tile
            label="Collateral"
            spoken="Collateral used"
            value={figures === null || figures.marginUsed === null ? UNAVAILABLE : formatDetailedUsd(figures.marginUsed)}
          />
          <Tile label="Entry" spoken="Entry price" value={figures === null ? UNAVAILABLE : formatPositionPrice(figures.entryPrice, places)} />
        </View>
        <View style={styles.tileRow}>
          <Tile
            flash={mark}
            label="Mark"
            spoken="Mark price"
            value={mark === null ? UNAVAILABLE : formatPerpPrice(mark)}
          />
          <Tile
            label="Liq. price"
            spoken={liquidationSpoken(liquidation)}
            tone={liquidation === null || liquidation.kind !== 'price' ? 'muted' : 'negative'}
            value={liquidationText(liquidation, places)}
          />
        </View>
      </View>
      {editableProtection && editProtection !== null ? (
        <PositionProtectionRow
          disabled={closeDisabled}
          onEdit={() => editProtection(position, { leverage, mark: snapshot?.price ?? null, tickSize: market?.tickSize ?? '' })}
          places={places}
          position={position}
          spoken={`${position.symbol} ${side}, ${positionLabel}`}
        />
      ) : null}
    </View>
  );

  if (onOpen === undefined) return card;

  // The card gives a little under the finger and opens its market on release. Close keeps its own touch:
  // the innermost control under a finger takes it, so closing never opens the market too. Kept out of the
  // accessibility tree, where the name carries the same action, so every figure and Close stay readable.
  return (
    <PressableScale accessible={false} onPress={onOpen} pressedScale={0.985}>
      {card}
    </PressableScale>
  );
}

/**
 * The trade's direction as a 3D object: `pump` (green, up and right) or `dump` (red, down and right),
 * never colour alone. Each new figure (`pulse`) nudges it a few points along its direction and lets it
 * spring back; when the trade turns, the new arrow pops in. Nothing on first paint or under reduce motion.
 */
function DirectionArrow({ face, pulse }: { readonly face: 'up' | 'down'; readonly pulse: string }) {
  const reduceMotion = useReducedMotion();
  const push = useSharedValue(0);
  const scale = useSharedValue(1);
  const shown = useRef({ face, pulse });
  useEffect(() => {
    const before = shown.current;
    shown.current = { face, pulse };
    if (reduceMotion) return;
    if (before.face !== face) {
      scale.set(withSequence(
        withTiming(motion.positionCard.popScale, { duration: motion.positionCard.outMs, easing: Easing.out(Easing.quad) }),
        withSpring(1, motion.positionCard.pop),
      ));
      return;
    }
    if (before.pulse === pulse) return;
    push.set(withSequence(
      withTiming(1, { duration: motion.positionCard.outMs, easing: Easing.out(Easing.quad) }),
      withSpring(0, motion.positionCard.settle),
    ));
  }, [face, pulse, push, reduceMotion, scale]);
  const up = face === 'up';
  const style = useAnimatedStyle(() => {
    const distance = push.get() * motion.positionCard.nudge;
    return {
      transform: [{ translateX: distance }, { translateY: up ? -distance : distance }, { scale: scale.get() }],
    };
  });
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={style}>
      <Icon3D name={up ? 'pump' : 'dump'} size={ARROW} />
    </Animated.View>
  );
}

/**
 * One compact stat on its grey tile: a small label over its figure. Given `flash`, the tile blinks green
 * or red each time that price moves up or down, and fades back to grey.
 */
function Tile({
  flash,
  label,
  spoken,
  tone = 'plain',
  value,
}: {
  readonly flash?: Amount | null;
  readonly label: string;
  readonly spoken: string;
  readonly tone?: Tone;
  readonly value: string;
}) {
  return (
    <View accessibilityLabel={`${spoken}: ${value}`} accessible style={styles.tile}>
      {flash === undefined ? null : <TickFlash price={flash} />}
      <Text style={styles.tileLabel}>{label}</Text>
      <Text selectable style={[styles.tileValue, { color: value === UNAVAILABLE ? colors.textMuted : INK[tone] }]}>
        {value}
      </Text>
    </View>
  );
}

/** The tile's blink: the move's colour comes in fast and fades out slowly. Opacity only; none on first paint. */
function TickFlash({ price }: { readonly price: Amount | null }) {
  const reduceMotion = useReducedMotion();
  const up = useSharedValue(0);
  const down = useSharedValue(0);
  const last = useRef<bigint | null>(price?.baseUnits ?? null);
  const units = price?.baseUnits ?? null;
  useEffect(() => {
    const before = last.current;
    last.current = units;
    if (reduceMotion || before === null || units === null || units === before) return;
    const blink = withSequence(
      withTiming(1, { duration: motion.positionCard.flashInMs }),
      withTiming(0, { duration: motion.positionCard.flashOutMs, easing: Easing.out(Easing.quad) }),
    );
    (units > before ? up : down).set(blink);
  }, [down, reduceMotion, units, up]);
  const upStyle = useAnimatedStyle(() => ({ opacity: up.get() }));
  const downStyle = useAnimatedStyle(() => ({ opacity: down.get() }));
  return (
    <>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: filterKey.green.fill }, upStyle]} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: filterKey.red.fill }, downStyle]} />
    </>
  );
}

function amountTone(value: Amount | null): Tone {
  if (value === null || value.baseUnits === 0n) return 'plain';
  return value.baseUnits > 0n ? 'positive' : 'negative';
}

function liquidationText(level: LiquidationLevel | null, places: number | null): string {
  if (level === null || level.kind === 'unknown') return UNAVAILABLE;
  return formatPositionPrice(level.price, places);
}

function liquidationSpoken(level: LiquidationLevel | null): string {
  return level !== null && level.kind === 'belowZero'
    ? 'Liquidation price, below zero, which the price cannot reach'
    : 'Liquidation price';
}

const styles = StyleSheet.create({
  // A raised white slab, like the neutral raised button: a grey edge round the face and a deeper lip along
  // its foot (Duolingo's bottom edge), on the grey page with no shadow. 20 in and 20 between the three
  // blocks, more than inside them, so the card breathes and each block reads as one group.
  card: {
    gap: spacing.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderBottomWidth: CARD_LIP,
    borderColor: light.button.neutral.lip,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  identity: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0, gap: spacing.sm },
  name: { flexShrink: 1, minWidth: 0, gap: spacing.xxs },
  symbolLine: { flexDirection: 'row', alignItems: 'center', gap: dp(2) },
  // The name: 17 semibold, 16.9:1 on white.
  symbol: { ...interfaceType.headline, flexShrink: 1, color: colors.textPrimary },
  setupLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  badge: { paddingHorizontal: spacing.xs, paddingVertical: 1, borderRadius: radii.pill },
  badgeLabel: interfaceType.badge,
  // 6.0:1 on white.
  multiple: { ...interfaceType.figureCaption, color: colors.textMuted },
  // The arrow, the return and the dollar figure on one line, straight on the card.
  result: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xs },
  // 24 bold tabular, the card's one large figure: 4.9:1 (green) and 5.8:1 (red) on white.
  rate: interfaceType.figureLarge,
  spacer: { flexGrow: 1 },
  pnl: interfaceType.figure,
  tiles: { gap: spacing.sm },
  tileRow: { flexDirection: 'row', gap: spacing.sm },

  // Compact grey stats: the light grey (neutral 3) on a thin lip one step deeper (neutral 5), a small label
  // over its figure, both on the tile's left edge so the three read as one aligned row. No border.
  tile: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    gap: dp(2),
    paddingVertical: spacing.xs + dp(2),
    paddingHorizontal: spacing.sm,
    borderBottomWidth: TILE_LIP,
    borderBottomColor: neutral[5],
    borderRadius: radii.sm + dp(2),
    borderCurve: 'continuous',
    backgroundColor: neutral[3],
  },
  // Inter SemiBold 15 tabular, 15.2:1 on the tile (13.6:1 or more mid-blink); the liquidation price 5.2:1.
  tileValue: typography.positionStatValue,
  // Inter Medium 12 in the secondary ink, 7.0:1 on the tile.
  tileLabel: { ...typography.positionStatLabel, color: colors.textSecondary },
});
