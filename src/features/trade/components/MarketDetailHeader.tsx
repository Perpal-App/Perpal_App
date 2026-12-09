import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { RiseInView } from '@/components/motion/RiseInView';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import type { PhoenixMarket } from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const SIDE = layout.minTouchTarget;
const CHEVRON = dp(24);
const LOGO_SIZE = dp(28);
/** The badge's raised edge, the chips' and buttons' depth language. */
const BADGE_LIP = dp(3);
const BOOK_ICON = dp(32);

/**
 * The top bar, laid out the way Phantom's token page is: a bare back chevron at the left edge and the
 * instrument centred over the page (its mark, its pair, its leverage), balanced by an empty slot of
 * the same width on the right so the title sits on the true centre line. The name, the live price and
 * the move sit large under it at the head of the chart (`MarketPriceChart`). The loading form uses the
 * same styles, so nothing moves when the market lands.
 */
export function MarketDetailHeader({
  backLabel = 'Back to markets',
  market,
  trailing = null,
}: {
  readonly backLabel?: string;
  readonly market: PhoenixMarket;
  /** The right slot (the order book's button); empty, it still balances the back control. */
  readonly trailing?: ReactNode;
}) {
  return (
    <RiseInView style={styles.bar}>
      <BackButton label={backLabel} />
      <View accessibilityRole="header" accessible accessibilityLabel={`${market.baseAsset}-USD, up to ${market.maxLeverage} times leverage`} style={styles.title}>
        <MarketLogo size={LOGO_SIZE} symbol={market.baseAsset} url={market.iconUrl} />
        <FitText containerStyle={styles.pairBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.pair}>
          {`${market.baseAsset}-USD`}
        </FitText>
        <View style={styles.leverage}>
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.leverageText}>{market.maxLeverage}×</Text>
        </View>
      </View>
      <View style={[styles.side, styles.trailing]}>{trailing}</View>
    </RiseInView>
  );
}

/**
 * Opens the market's order book on its own screen: the 3D book, the full slot, pressed down a touch
 * on the shared press scale like every gamified control.
 */
export function OrderBookButton({ venueRef }: { readonly venueRef: string }) {
  const router = useRouter();
  return (
    <PressableScale
      accessibilityHint="Opens the live order book"
      accessibilityLabel="Order book"
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/order-book/[venueRef]', params: { venueRef } })}
      style={styles.trailingButton}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name="book" size={BOOK_ICON} />
      </View>
    </PressableScale>
  );
}

export function MarketDetailHeaderSkeleton() {
  return (
    <View accessibilityLabel="Loading market" accessibilityRole="progressbar" style={styles.bar}>
      <BackButton label="Back" />
      <View style={styles.title}>
        <Skeleton height={LOGO_SIZE} radius={LOGO_SIZE / 2} width={LOGO_SIZE} />
        <SkeletonText role="label" width={dp(96)} />
      </View>
      <View style={styles.side} />
    </View>
  );
}

/** Leaving the screen: a bare line chevron, as on iOS and Phantom, with a full 48pt target. */
function BackButton({ label }: { readonly label: string }) {
  const router = useRouter();
  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => router.back()}
      style={styles.side}
    >
      <Svg height={CHEVRON} viewBox="0 0 24 24" width={CHEVRON}>
        <Path d="M15 4.5 7.5 12l7.5 7.5" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} />
      </Svg>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  bar: { minHeight: SIDE, flexDirection: 'row', alignItems: 'center' },
  // The chevron sits on the page's edge line, not inset by its target's padding.
  side: { width: SIDE, height: SIDE, flexShrink: 0, alignItems: 'flex-start', justifyContent: 'center' },
  trailing: { alignItems: 'flex-end' },
  trailingButton: { width: SIDE, height: SIDE, alignItems: 'flex-end', justifyContent: 'center' },
  title: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  // The pair as the screen's title: Poppins Bold 20, 16.8:1 on the page.
  // Its own width while it fits, so the group stays centred; it gives way (and scales) on a narrow bar.
  pairBox: { flexShrink: 1, alignSelf: 'center' },
  pair: { ...typography.navTitle, color: colors.textPrimary },
  // The leverage as a raised violet key, the chosen filter chip's material: the pale violet fill on a
  // deeper violet lip along its foot, a squircle pill, its figure in violet ink at 7.02:1. It sits on
  // the title's centre line, the figure a step under the title so the pair still leads.
  leverage: {
    flexShrink: 0,
    minHeight: dp(28) + BADGE_LIP,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingTop: 1,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    borderBottomWidth: BADGE_LIP,
    borderBottomColor: light.filterTone.violet.lip,
    backgroundColor: light.filterTone.violet.fill,
  },
  leverageText: { ...typography.badgeFigure, color: light.filterTone.violet.ink, fontVariant: ['tabular-nums'] },
});
