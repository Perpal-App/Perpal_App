import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';

import { FitText } from '@/components/ui/FitText';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { amountFromBaseUnits, formatAmount, formatPerpPrice, parseAmount } from '@/domain/money/amount';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { TicketFigure } from './TicketFigure';
import { dp, textCap } from '@/theme/density';
const price = (value: string) => formatPerpPrice(parseAmount(value, 10));
const sol = (value: bigint) => `${formatAmount(amountFromBaseUnits(value, 9))} SOL`;
export function TicketOrderQuote({ plan }: { readonly plan: PhoenixOrderPlan }) {
  const rent = (plan.setupRentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  const cross = plan.marginMode === 'cross';
  return (
    <>
      {plan.risk?.liquidationPrice == null ? null : (
        <TicketFigure
          label={cross ? 'Est. cross liq.' : 'Est. liquidation'}
          screenReaderLabel={cross ? 'Estimated liquidation with shared collateral' : 'Estimated liquidation'}
          value={price(plan.risk.liquidationPrice)}
          wrap
        />
      )}
      {plan.takeProfit === null ? null : <TicketFigure label="Take profit" value={price(plan.takeProfit.stopPrice)} wrap />}
      {plan.stopLoss === null ? null : <TicketFigure label="Stop loss" value={price(plan.stopLoss.stopPrice)} wrap />}
      {rent === 0n ? null : <TicketFigure label="Account rent" value={sol(rent)} wrap />}
    </>
  );
}

/**
 * The notes for an order on a market the reader already holds, under the figures and across the ticket's
 * full width, the way its chips and keypad are: the card's edge on theirs, its icon on the figures' labels.
 * `null` when there is nothing to say.
 */
export function TicketOrderNotices({ asset, plan }: { readonly asset: string; readonly plan: PhoenixOrderPlan }) {
  const change = plan.positionChange;
  const hasProtection = plan.takeProfit !== null || plan.stopLoss !== null;
  const replaces = hasProtection && change !== null;
  const reverseHint = change?.kind === 'reverse' && !hasProtection;
  if (change === null && !replaces && !reverseHint) return null;
  return (
    <View style={styles.notices}>
      {change === null ? null : (
        <TicketNotice icon="warning" live {...positionUpdateNote(change, plan.side, asset)} tone="gold" />
      )}
      {replaces ? <TicketNotice icon="bullseye" text="Replaces your current TP/SL" tone="sky" /> : null}
      {reverseHint ? <TicketNotice icon="bullseye" text="Set TP/SL after it fills" tone="sky" /> : null}
    </View>
  );
}

/**
 * A note about a trade on a market the reader already holds, set apart from the figures as its own small
 * solid card: a 3D mark, then the line, on a filter key's fill with a 2pt lip in the same hue. Gold for what
 * the order does to the open position, sky for what it does to its TP/SL. Fades in where it lands.
 */
function TicketNotice({ icon, live = false, text, tone, value }: {
  readonly icon: Icon3DName;
  readonly live?: boolean;
  readonly text: string;
  readonly tone: 'gold' | 'sky';
  /** A figure set at the card's right edge, like the rows above: the position's size after the order. */
  readonly value?: string;
}) {
  const reduceMotion = useReducedMotion();
  const key = light.filterKey[tone];
  return (
    <Animated.View
      {...(reduceMotion ? {} : { entering: FadeIn.duration(motion.valueFadeMs) })}
      style={[styles.notice, { backgroundColor: key.fill, borderBottomColor: key.lip }]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={icon} size={NOTICE_ICON} />
      </View>
      <FitText
        {...(live ? { accessibilityLiveRegion: 'polite' as const } : {})}
        accessibilityLabel={value === undefined ? text : `${text}, ${value}`}
        containerStyle={styles.noticeTextBox}
        maxFontSizeMultiplier={NOTICE_TEXT_CAP}
        minScale={0.8}
        style={styles.noticeText}
      >
        {text}
      </FitText>
      {value === undefined ? null : (
        <FitText
          accessibilityElementsHidden
          containerStyle={styles.noticeValueBox}
          importantForAccessibility="no"
          maxFontSizeMultiplier={NOTICE_TEXT_CAP}
          minScale={0.8}
          style={[styles.noticeValue, { color: key.ink }]}
        >
          {value}
        </FitText>
      )}
    </Animated.View>
  );
}

const NOTICE_ICON = dp(24);
const NOTICE_TEXT_CAP = textCap(1.15);

const styles = StyleSheet.create({
  // The notes as one group: 12 clear of the last figure, 8 between them.
  notices: { marginTop: spacing.sm, gap: spacing.xs },
  // Its own card across the ticket's width. 8 in at the sides, the figures' own inset, so the icon starts on
  // the labels' edge and the size ends on the values'; 12 top and bottom; the 16 corner; the hue's lip.
  notice: {
    minHeight: dp(48),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderBottomWidth: 2,
    borderRadius: radii.md,
    borderCurve: 'continuous',
  },
  // 14 in the hue's ink: gold 5.5:1, sky 5.6:1 on the fill.
  // One line, bold 14 in the primary ink (14.8:1 on gold, 13.7:1 on sky): read before the order. The
  // text takes the width and gives way first; the figure keeps its whole width at the right.
  // Both boxes give way in proportion when the line is full, so each scales a little instead of being cut.
  noticeTextBox: { flexGrow: 1, flexShrink: 1, alignSelf: 'center' },
  noticeValueBox: { flexShrink: 1, alignSelf: 'center' },
  noticeText: { ...typography.noticeLabel, color: colors.textPrimary },
  // Inter SemiBold 15 tabular, the figures' face; gold 5.5:1, sky 5.6:1.
  noticeValue: { ...typography.positionStatValue, includeFontPadding: false },
});

function positionUpdateNote(
  change: NonNullable<PhoenixOrderPlan['positionChange']>,
  side: PhoenixOrderPlan['side'],
  asset: string,
): { readonly text: string; readonly value?: string } {
  // One line, said against the trade already open on this market ("your open short"), so it is clear the
  // order changes that one rather than opening another. The size it comes to sits at the right.
  const open = `your open ${change.previous.side}`;
  if (change.kind === 'close') return { text: `Closes ${open}` };
  const value = `${change.projectedAmount}\u00a0${asset}`;
  if (change.kind === 'reverse') return { text: `Flips ${open} to ${side}`, value };
  return { text: `${change.kind === 'increase' ? 'Adds to' : 'Reduces'} ${open}`, value };
}
