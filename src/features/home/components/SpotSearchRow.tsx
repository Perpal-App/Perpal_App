import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { TokenLogo, type TokenRowMarket } from '@/features/portfolio/public';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const LOGO = dp(40);
const PADDING = spacing.sm;

/**
 * A token in search results, built like the Perps card above it so the two lists read as one: a white
 * card with a hairline edge, the 24 corner, its logo, the ticker over the token's name, its price and
 * 24h move where the feed has them, and its keys (bookmark, price alert) inside the card at the right, a
 * hair apart. The card opens the token; each key takes its own press.
 */
export function SpotSearchRow({ actions, gutter, logoUrl, market, name, onPress, symbol, verified }: {
  /** The card's keys (the star and the bell), drawn at its right edge. */
  readonly actions: ReactNode;
  /** The screen's content gutter, the same edge as the Perps cards, the headings, and the search. */
  readonly gutter: number;
  readonly logoUrl: string | null;
  readonly market: TokenRowMarket | null;
  readonly name: string;
  readonly onPress: () => void;
  readonly symbol: string;
  readonly verified: boolean;
}) {
  const price = market?.price ?? null;
  const change = market?.change ?? null;
  const ticker = <Text numberOfLines={1} style={styles.symbol}>{symbol}</Text>;
  return (
    <PressableScale
      accessibilityLabel={[symbol, name, verified ? 'Jupiter verified' : null, price, change].filter(Boolean).join(', ')}
      accessibilityRole="button"
      onPress={onPress}
      pressedScale={0.98}
      style={[styles.card, { marginHorizontal: gutter }]}
    >
      <TokenLogo size={LOGO} url={logoUrl} />
      <View style={styles.body}>
        <View style={styles.line}>
          {verified ? (
            <View style={styles.symbolLine}>
              {ticker}
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Icon3D name="shield" size={dp(18)} />
              </View>
            </View>
          ) : ticker}
          {price === null ? null : (
            <FitText containerStyle={styles.figureBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.price, styles.figureEnd]}>{price}</FitText>
          )}
        </View>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.name}>{name}</Text>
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
      </View>
      <View style={styles.actions}>{actions}</View>
    </PressableScale>
  );
}

/** A token card's shape while a lookup runs, the same size and edge, so a result lands where it was held. */
export function SpotSearchRowSkeleton({ gutter }: { readonly gutter: number }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.card, { marginHorizontal: gutter }]}>
      <Skeleton height={LOGO} radius={radii.pill} width={LOGO} />
      <View style={styles.body}>
        <SkeletonText metrics={typography.rowLabel} width={dp(72)} />
        <SkeletonText metrics={typography.caption} width={dp(120)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The Perps card's look: white on the page with a hairline edge, 12 in, the 24 corner, 8 apart.
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
    padding: PADDING,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  body: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  symbolLine: { minWidth: 0, flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  // The ticker and price, 16.9:1 on white; the name in the secondary ink, 7.6:1.
  symbol: { ...typography.rowLabel, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  price: { ...typography.rowFigure, flexShrink: 0, color: colors.textPrimary },
  // A figure keeps its width up to 60% of the line, then shrinks to fit; the ticker or name gives way first.
  figureBox: { flexShrink: 0, maxWidth: '60%', alignSelf: 'center' },
  figureEnd: { textAlign: 'right' },
  name: { ...typography.caption, flexShrink: 1, minWidth: 0, color: colors.textSecondary },
  change: { ...typography.caption, flexShrink: 0, fontFamily: typography.buttonCompact.fontFamily, fontVariant: ['tabular-nums'] },
  // Gain in the green chip ink (4.6:1 on white), loss in the loss ink (5.8:1).
  up: { color: light.filterTone.green.ink },
  down: { color: colors.negative },
  // The keys sit tight together, 4 apart.
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
});
