import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Collapsible } from '@/components/motion/Collapsible';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { FitText } from '@/components/ui/FitText';
import { sharedWalletData } from '@/features/account/hooks/walletBalanceCache';
import {
  summarizeNotification,
  type NotificationFact,
  type NotificationStatusTone,
} from '@/features/home/components/notificationSummary';
import { NotificationTransaction } from './NotificationTransaction';
import { useLiveTradeFacts } from '@/features/home/components/useLiveTradeFacts';
import { TokenLogo } from '@/features/portfolio/public';
import { AssetMark } from '@/features/price-alerts/public';
import { priceAlertNotificationText } from '@/integrations/price-alerts/notificationText';
import { REFERENCE_ASSETS, type PriceAlert } from '@/integrations/price-alerts/protocol';
import { usdAlertPrice } from '@/integrations/price-alerts/notificationText';
import {
  removeInAppNotification,
  type InAppNotification,
  type InAppNotificationKind,
} from '@/storage/inAppNotifications';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const MARK = dp(30);
const BADGE = dp(15);
const DOT = dp(8);
const LOGO = dp(18);
const FACT_MARK = dp(20);
const MAX_TEXT_SCALE = 1.3;
/** A swipe past this share of the row, or a flick faster than this (pt/s), deletes a read row. */
const DELETE_SHARE = 0.35;
const DELETE_VELOCITY = -900;
const SETTLE = { duration: 240, dampingRatio: 1 } as const;
const AWAY = { duration: 180, easing: Easing.in(Easing.cubic) } as const;

/** Each row's subheading names its kind, so a line like `BTC $47,560 → $47,559.7` says what it is. */
const KIND_LABELS: Readonly<Record<InAppNotificationKind, string>> = {
  arena: 'Perps Arena',
  trade: 'Trade',
  funding: 'Funding',
  withdrawal: 'Send',
  wallet: 'Wallet',
  'price-alert': 'Price alert',
};
const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

const MARKS: Readonly<Record<InAppNotificationKind, Icon3DName>> = {
  arena: 'swords',
  trade: 'trend',
  funding: 'deposit',
  withdrawal: 'withdraw',
  wallet: 'swap',
  'price-alert': 'coins',
};

/**
 * One event on one line: the kind's 3D mark with a solid outcome badge, a short name, the tokens' logos
 * and the amount. Tapping opens a brief line under it (the time and what happened) and reads it.
 * A read row can be swiped left to delete; an unread one gives a little and springs back. Every
 * movement is a transform on the UI thread, and the row's height changes on the card curve.
 */
export const NotificationRow = memo(function NotificationRow({
  alertLogos,
  expanded,
  item,
  onToggle,
  priceAlert,
}: {
  readonly alertLogos?: ReadonlyMap<string, string> | undefined;
  readonly expanded: boolean;
  readonly item: InAppNotification;
  readonly onToggle: (item: InAppNotification) => void;
  readonly priceAlert?: PriceAlert | undefined;
}) {
  const reduceMotion = useReducedMotion();
  const unread = item.readAtMs === null;
  const shift = useSharedValue(0);
  const width = useSharedValue(0);
  const swipe = useMemo(() => Gesture.Pan()
    .activeOffsetX([-12, 12])
    .failOffsetY([-10, 10])
    .onUpdate((event) => {
      const x = Math.min(event.translationX, 0);
      shift.set(unread ? x * 0.2 : x);
    })
    .onEnd((event) => {
      const far = -shift.get() > width.get() * DELETE_SHARE || event.velocityX < DELETE_VELOCITY;
      if (!unread && far) {
        shift.set(withTiming(-width.get(), AWAY, (done) => {
          if (done === true) runOnJS(removeInAppNotification)(item.id);
        }));
        return;
      }
      shift.set(withSpring(0, SETTLE));
    }), [item.id, shift, unread, width]);
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shift.get() }] }));
  const binStyle = useAnimatedStyle(() => ({ opacity: Math.min(-shift.get() / 48, 1) }));
  const summary = useMemo(() => summarizeNotification(item), [item]);
  const isPriceAlert = item.kind === 'price-alert';
  const alertText = priceAlert?.trigger != null
    ? priceAlertNotificationText(priceAlert.asset, priceAlert.target, priceAlert.trigger.price)
    : null;
  const alertAsset = isPriceAlert ? priceAlert?.asset ?? REFERENCE_ASSETS.find((asset) =>
    asset.symbol === (item.tokens?.[0] ?? item.title.replace(/ price target reached$/u, ''))) : undefined;
  const title = alertText?.line ?? summary.title;
  // A crossing too small to show reads `<0.01%`, never `−<0.01%`.
  const amount = (alertText?.change ?? summary.amount)?.replace(/^[+\u2212-](?=<)/u, '') ?? null;
  const facts = isPriceAlert ? priceAlertFacts(item, priceAlert) : summary.facts;
  // The details mount on the first open and then stay, so closing folds them away instead of cutting them.
  const [opened, setOpened] = useState(expanded);
  if (expanded && !opened) setOpened(true);
  const { pair, amountToken } = summary;
  const amountLogo = isPriceAlert || amountToken === null ? null : logoFor(amountToken);
  const spoken = isPriceAlert ? alertText?.spoken ?? item.message : [title, amount].filter(Boolean).join(', ');
  const statusTone = summary.facts.find((fact) => fact.status !== undefined)?.status ?? null;
  // The kind and the time; the day is the section header above.
  const category = summary.arenaIcon ? KIND_LABELS.arena : KIND_LABELS[item.kind];
  const subheading = `${category} · ${TIME.format(new Date(item.createdAtMs))}`;

  const glide = reduceMotion ? {} : { layout: CARD_RESIZE };
  return (
    <Animated.View {...glide} onLayout={(event) => width.set(event.nativeEvent.layout.width)}>
      {/* The bin behind the row, revealed as it slides away. Only read rows can be deleted. */}
      {unread ? null : (
        <Animated.View pointerEvents="none" style={[styles.bin, binStyle]}>
          <Svg height={dp(18)} viewBox="0 0 24 24" width={dp(18)}>
            <Path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke={light.textOnSolid} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} />
          </Svg>
        </Animated.View>
      )}
      <GestureDetector gesture={swipe}>
        {/* The white card itself glides to its new height on the card curve, with the fold inside it and
            the rows around it, so nothing snaps while the details open or close. */}
        <Animated.View {...glide} style={[styles.card, rowStyle]}>
          <Pressable
            accessibilityActions={unread ? undefined : [{ name: 'delete', label: 'Delete' }]}
            accessibilityHint={expanded ? 'Hides the details' : 'Shows the details'}
            accessibilityLabel={`${category}, ${spoken}${unread ? ', unread' : ''}`}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === 'delete') removeInAppNotification(item.id);
            }}
            onPress={() => onToggle(item)}
            style={styles.row}
          >
            <View style={styles.line}>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.mark}>
                {alertAsset !== undefined && alertLogos !== undefined
                  ? <AssetMark asset={alertAsset} logos={alertLogos} size={MARK} />
                  : <Icon3D name={summary.arenaIcon ?? MARKS[item.kind]} size={MARK} />}
                {statusTone === null || statusTone === 'info' ? null : <OutcomeBadge tone={statusTone} />}
              </View>
              {/* The title over its subheading (the kind and the time). */}
              <View style={styles.copy}>
                {pair === null ? (
                  <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.title, isPriceAlert && styles.alertText, !unread && styles.read]}>
                    {title}
                  </FitText>
                ) : (
                  // A swap names its pair, each ticker with its logo: `[USDC] USDC → [SOL] SOL`.
                  <View style={styles.pairLine}>
                    <TokenLogo size={LOGO} url={logoFor(pair[0])} />
                    <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={[styles.pairText, !unread && styles.read]}>{pair[0]}</Text>
                    <Arrow />
                    <TokenLogo size={LOGO} url={logoFor(pair[1])} />
                    <Text maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)} numberOfLines={1} style={[styles.pairText, !unread && styles.read]}>{pair[1]}</Text>
                  </View>
                )}
                <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.subheading}>{subheading}</FitText>
              </View>
              {amount === null ? null : (
                <View style={styles.amountLine}>
                  {amountLogo === null ? null : <TokenLogo size={LOGO} url={amountLogo} />}
                  <FitText
                    containerStyle={styles.amountBox}
                    maxFontSizeMultiplier={textCap(1.15)}
                    minScale={0.8}
                    style={[styles.amount, isPriceAlert && styles.alertText]}
                  >
                    {amount}
                  </FitText>
                </View>
              )}
              <View style={[styles.dot, unread && styles.dotOn]} />
            </View>
          </Pressable>
          {opened ? (
            <Collapsible collapsed={!expanded} fade="fold">
              <View style={styles.details}>
                {item.kind === 'trade' && expanded
                  ? <TradeFacts facts={facts} item={item} />
                  : facts.map((fact) => <FactRow fact={fact} key={fact.label} />)}
                {expanded ? <NotificationTransaction item={item} /> : null}
              </View>
            </Collapsible>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
});

/**
 * A price alert's details, one fact a line: the target, the price it was seen at (cents from $1 up, four
 * significant digits under), and which way it crossed. The time is on the row already, so not here.
 */
function priceAlertFacts(item: InAppNotification, alert: PriceAlert | undefined): readonly NotificationFact[] {
  if (alert?.trigger == null) {
    // Without the alert on hand, its sentence up to the price, without the trailing "at …".
    return [{ icon: 'dollar', label: 'Alert', value: item.message.replace(/\s+at\s.*$/u, '').replace(/\.$/u, '') }];
  }
  return [
    { icon: 'bullseye', label: 'Target', value: usdAlertPrice(alert.target) },
    { icon: 'dollar', label: 'Price', value: shortUsd(alert.trigger.price) },
    {
      icon: alert.direction === 'above' ? 'trend' : 'trendDown',
      label: 'Move',
      value: alert.direction === 'above' ? 'Rose above target' : 'Fell below target',
      tone: alert.direction === 'above' ? 'up' : 'down',
    },
  ];
}

/** A price at a glance: two places from $1 up (rounded half up), four significant digits under $1. */
function shortUsd(price: string): string {
  const [whole = '0', fraction = ''] = price.split('.');
  if (/[1-9]/u.test(whole)) {
    const cents = (BigInt(whole + fraction.padEnd(3, '0').slice(0, 3)) + 5n) / 10n;
    const text = cents.toString().padStart(3, '0');
    return usdAlertPrice(`${text.slice(0, -2)}.${text.slice(-2)}`);
  }
  const lead = fraction.search(/[1-9]/u);
  return lead === -1 ? '$0.00' : usdAlertPrice(`0.${fraction.slice(0, lead + 4).padEnd(2, '0')}`);
}

/**
 * A trade's details: while it is live, its status and profit or loss at the streamed mark; once it is
 * closed (or never went through), its basic facts.
 */
function TradeFacts({ facts, item }: { readonly facts: readonly NotificationFact[]; readonly item: InAppNotification }) {
  const live = useLiveTradeFacts(item);
  return (live ?? facts).map((fact) => <FactRow fact={fact} key={fact.label} />);
}

/** One fact: the token's logo (or a small 3D mark), the label, and the value on the right. */
function FactRow({ fact }: { readonly fact: NotificationFact }) {
  const logo = fact.token === undefined ? null : logoFor(fact.token);
  return (
    <View accessibilityLabel={`${fact.label}, ${fact.value}`} accessible style={styles.fact}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.factMark}>
        {fact.status !== undefined ? <StatusMark tone={fact.status} />
          : logo === null ? <Icon3D name={fact.icon} size={FACT_MARK} /> : <TokenLogo size={FACT_MARK} url={logo} />}
      </View>
      <FitText containerStyle={styles.factLabelBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.factLabel}>{fact.label}</FitText>
      {/* Not selectable: on Android a selectable text ignores its line limit, wrapped and was cut by the
          row. Two lines at most, for a value that is long at a large text size. */}
      <Text
        maxFontSizeMultiplier={textCap(MAX_TEXT_SCALE)}
        ellipsizeMode="tail"
        numberOfLines={2}
        style={[
          styles.factValue,
          fact.tone === 'down' && styles.factDown,
          fact.tone === 'up' && styles.factUp,
          fact.status !== undefined && { color: STATUS[fact.status].ink },
        ]}
      >
        {fact.value}
      </Text>
    </View>
  );
}

/**
 * A status as a solid disc with a white glyph, never colour alone: a tick (complete), a cross (failed,
 * expired, liquidated), a clock (pending), a dash (cancelled) or an i (information).
 */
const STATUS: Readonly<Record<NotificationStatusTone, { readonly fill: string; readonly ink: string; readonly glyph: string }>> = {
  done: { fill: light.button.green.face, ink: colors.positive, glyph: 'M5 12.6 9.8 17.3 19 7.6' },
  failed: { fill: light.button.red.face, ink: colors.negative, glyph: 'M7 7 17 17M17 7 7 17' },
  pending: { fill: light.button.orange.face, ink: light.historyPendingInk, glyph: 'M12 6.5V12l3.6 2.2' },
  cancelled: { fill: colors.textMuted, ink: colors.textSecondary, glyph: 'M7 12h10' },
  info: { fill: light.button.violet.face, ink: colors.textPrimary, glyph: 'M12 11v6M12 7.2v.2' },
};

function StatusMark({ tone }: { readonly tone: NotificationStatusTone }) {
  const { fill, glyph } = STATUS[tone];
  return (
    <View style={[styles.statusDisc, { backgroundColor: fill }]}>
      <Svg height={dp(12)} viewBox="0 0 24 24" width={dp(12)}>
        <Path d={glyph} fill="none" stroke={light.textOnSolid} strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.4} />
      </Svg>
    </View>
  );
}

/** The pair's arrow, drawn so it sits on the line's centre rather than the text baseline. */
function Arrow() {
  return (
    <Svg height={dp(12)} viewBox="0 0 24 24" width={dp(12)}>
      <Path d="M4 12h15M14 6.5l5.5 5.5-5.5 5.5" fill="none" stroke={colors.textSecondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.6} />
    </Svg>
  );
}

/** A token's logo by its ticker, from the wallet metadata already in memory; null when not known. */
function logoFor(symbol: string): string | null {
  for (const entry of sharedWalletData.metadata.values()) {
    if (entry.symbol === symbol && entry.imageUrl !== null) return entry.imageUrl;
  }
  return null;
}

/** The status's solid disc on the mark's lower right, small, with a white ring to set it off. */
function OutcomeBadge({ tone }: { readonly tone: NotificationStatusTone }) {
  const { fill, glyph } = STATUS[tone];
  return (
    <View style={[styles.badge, { backgroundColor: fill }]}>
      <Svg height={dp(9)} viewBox="0 0 24 24" width={dp(9)}>
        <Path d={glyph} fill="none" stroke={light.textOnSolid} strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.8} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  // A solid white card on the grey panel, so each row stands off it without a border; clipped to its
  // corners so the fold inside it never shows past them.
  card: { overflow: 'hidden', borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  row: {
    paddingVertical: spacing.sm,
    paddingLeft: spacing.sm,
    paddingRight: spacing.md,
  },
  line: { minHeight: MARK, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  mark: { width: MARK, height: MARK },
  badge: {
    position: 'absolute',
    right: dp(-4),
    bottom: dp(-3),
    width: BADGE,
    height: BADGE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BADGE / 2,
    borderWidth: 2,
    borderColor: light.sheet,
  },
  copy: { flex: 1, minWidth: 0, gap: dp(2) },
  // System face, medium, one line: 16.9:1 on white; read rows step back to 5.9:1.
  title: { ...typography.notificationTitle, color: colors.textPrimary },
  // The kind and the time, 13 in the secondary ink (5.9:1 on white).
  subheading: { ...typography.notificationDetail, color: colors.textSecondary },
  alertText: { ...typography.bodyCompact, fontVariant: typography.notificationFigure.fontVariant },
  read: { color: colors.textSecondary },
  pairLine: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  pairText: { ...typography.notificationTitle, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  // The amount keeps its width up to half the row, then shrinks to fit, never cut.
  amountLine: { flexShrink: 1, minWidth: 0, maxWidth: '50%', flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2) },
  amountBox: { flexShrink: 1, minWidth: 0, alignSelf: 'center' },
  amount: { ...typography.notificationFigure, flexShrink: 0, color: colors.textPrimary },
  // Always laid out, so reading a row never moves its amount.
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  dotOn: { backgroundColor: light.button.violet.face },
  // The details: a solid grey card inside the white row, one fact per line.
  details: {
    gap: dp(2),
    marginLeft: spacing.sm,
    marginRight: spacing.md,
    marginBottom: spacing.sm,
    paddingVertical: spacing.xxs,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  fact: { minHeight: dp(36), flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  factMark: { width: FACT_MARK, height: FACT_MARK, alignItems: 'center', justifyContent: 'center' },
  // 5.6:1 on the grey card.
  factLabel: { ...typography.notificationDetail, color: colors.textSecondary },
  factLabelBox: { width: dp(64), flexShrink: 0, alignSelf: 'center' },
  // 15.9:1 on the grey card; a failure's reason in the loss ink (5.3:1).
  factValue: { ...typography.notificationFigure, flex: 1, minWidth: 0, textAlign: 'right', color: colors.textPrimary },
  factDown: { color: colors.negative },
  factUp: { color: colors.positive },
  statusDisc: { width: FACT_MARK, height: FACT_MARK, alignItems: 'center', justifyContent: 'center', borderRadius: FACT_MARK / 2 },
  // The swipe's bin: solid red, as wide as the row, the glyph at the right.
  bin: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: spacing.lg,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.button.red.face,
  },
});
