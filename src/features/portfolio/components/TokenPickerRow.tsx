import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const LOGO = dp(40);
/** The card's corner: its 12 padding plus the logo's 20 radius, so the two curves are concentric. */
const CARD_RADIUS = spacing.sm + LOGO / 2;
const CHECK = dp(18);
/** A card arriving (a new list, a search result): a short fade, nothing that moves. */
const ARRIVE = FadeIn.duration(motion.tokenCard.fadeMs);

export type TokenRowMarket = {
  readonly price: string | null;
  readonly change: string | null;
  readonly up: boolean;
  readonly cap: string | null;
  readonly volume: string | null;
};

/**
 * One token as a compact card, two lines beside its logo and nothing else:
 *   TICKER                 $price (or your balance)
 *   MCap $38M · Vol $45M            +1.47%
 * Only the ticker names the token (no second name line). The facts and the move share the second line
 * in the quiet caption size, the move in its gain or loss ink. Every text is one line, so every card is
 * the same height. The chosen card takes the selected state layer and a check on its logo; a press
 * gives the gentle scale every control in the app uses.
 */
export function TokenPickerRow({
  balance,
  logoUrl,
  market = null,
  onPress,
  selected,
  source,
  symbol,
}: {
  /** Already formatted; null when unknown. */
  readonly balance: string | null;
  readonly logoUrl: string | null;
  /** Market figures can accompany a wallet balance. */
  readonly market?: TokenRowMarket | null;
  readonly onPress: () => void;
  readonly selected: boolean;
  /** Spoken only (the token's full name or a shortened mint); the card shows the ticker alone. */
  readonly source: string | null;
  readonly symbol: string;
}) {
  const figure = balance ?? market?.price ?? null;
  const facts = market === null ? '' : [
    market.cap === null ? null : `MCap ${market.cap}`,
    market.volume === null ? null : `Vol ${market.volume}`,
  ].filter(Boolean).join(' · ');
  const change = market?.change ?? null;
  return (
    <Animated.View entering={ARRIVE}>
      <PressableScale
        accessibilityLabel={[
          symbol, source, balance, balance === null ? market?.price : null, change,
          market?.cap == null ? null : `market cap ${market.cap}`,
          market?.volume == null ? null : `24-hour volume ${market.volume}`,
        ].filter(Boolean).join(', ')}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        onPress={onPress}
        pressedScale={0.98}
        style={[styles.card, selected && styles.selected]}
      >
        <View>
          <TokenLogo size={LOGO} url={logoUrl} />
          {selected ? (
            <View style={styles.check}>
              <Svg height={dp(10)} viewBox="0 0 24 24" width={dp(10)}>
                <Path d="M5 12.5 10 17.5 19 7" fill="none" stroke={light.textOnSolid} strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.6} />
              </Svg>
            </View>
          ) : null}
        </View>
        <View style={styles.body}>
          <View style={styles.line}>
            <Text numberOfLines={1} style={styles.symbol}>{symbol}</Text>
            {figure === null ? null : (
              <FitText containerStyle={styles.figureBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.figure, styles.figureEnd]}>
                {figure}
              </FitText>
            )}
          </View>
          {facts === '' && change === null ? null : (
            <View style={styles.line}>
              <FitText containerStyle={styles.factsBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.facts}>{facts}</FitText>
              {change === null ? null : (
                <FitText
                  containerStyle={styles.figureBox}
                  maxFontSizeMultiplier={textCap(1.15)}
                  minScale={0.8}
                  style={[styles.change, styles.figureEnd, market?.up === false ? styles.down : styles.up]}
                >
                  {change}
                </FitText>
              )}
            </View>
          )}
        </View>
      </PressableScale>
    </Animated.View>
  );
}

/** The card's logo size and corner, for the loading placeholders that hold the same shape. */
export const TOKEN_CARD_LOGO = LOGO;
export const TOKEN_CARD_RADIUS = CARD_RADIUS;

const styles = StyleSheet.create({
  // A card in the swap form's own field grey (the same surface as You pay / You receive), 12 in, the
  // logo centred on its two lines.
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  // The selected state layer (perpal-color-design); no edge.
  selected: { backgroundColor: light.tabActiveFill },
  // A small violet check on the logo's lower right, ringed in white so it sits on the logo.
  check: {
    position: 'absolute',
    right: dp(-2),
    bottom: dp(-2),
    width: CHECK,
    height: CHECK,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.surfaceElevated,
    backgroundColor: light.caret,
  },
  body: { flex: 1, minWidth: 0, gap: dp(2) },
  line: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  // The ticker and its price: semibold, 13.51:1 on the grey.
  symbol: { ...typography.rowLabel, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  figure: { ...typography.rowLabel, flexShrink: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  // A figure keeps its width up to 60% of the line, then shrinks to fit; the ticker gives way first.
  figureBox: { flexShrink: 0, maxWidth: '60%', alignSelf: 'baseline' },
  figureEnd: { textAlign: 'right' },
  factsBox: { flex: 1, minWidth: 0, alignSelf: 'baseline' },
  // 6.27:1 on the grey.
  facts: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  change: { ...typography.caption, flexShrink: 0, fontFamily: typography.buttonCompact.fontFamily, fontVariant: ['tabular-nums'] },
  // On the grey: up in the green chip ink (4.57:1), down in the loss ink (4.63:1).
  up: { color: light.filterTone.green.ink },
  down: { color: colors.negative },
});
