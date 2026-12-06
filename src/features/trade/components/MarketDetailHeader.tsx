import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Skeleton, SkeletonText } from '@/components/feedback/Skeleton';
import { RiseInView } from '@/components/motion/RiseInView';
import { PressableScale } from '@/components/ui/PressableScale';
import { MarketLogo } from '@/features/trade/components/MarketLogo';
import type { PhoenixMarket } from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';

const BACK_SIZE = 40;
const LOGO_SIZE = 28;

/**
 * The top bar: back, the market's mark, its pair, and its leverage. The name, the live price and the
 * move sit large under it at the head of the chart (`MarketPriceChart`), and the venue's figures are
 * rows under the chart (`MarketStatsList`). The loading form uses the same styles, so nothing moves.
 */
export function MarketDetailHeader({ market }: { readonly market: PhoenixMarket }) {
  return (
    <RiseInView style={styles.bar}>
      <BackButton />
      <MarketLogo size={LOGO_SIZE} symbol={market.baseAsset} url={market.iconUrl} />
      <Text adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={1} style={styles.pair}>
        {market.baseAsset}-USD
      </Text>
      <View accessibilityLabel={`Up to ${market.maxLeverage} times leverage`} accessible style={styles.leverage}>
        <Text style={styles.leverageText}>{market.maxLeverage}×</Text>
      </View>
    </RiseInView>
  );
}

export function MarketDetailHeaderSkeleton() {
  return (
    <View accessibilityLabel="Loading market" accessibilityRole="progressbar" style={styles.bar}>
      <BackButton />
      <Skeleton height={LOGO_SIZE} radius={LOGO_SIZE / 2} width={LOGO_SIZE} />
      <SkeletonText role="label" width={96} />
    </View>
  );
}

/** Leaving the screen: the round control the History screen uses, a line chevron in it. */
function BackButton() {
  const router = useRouter();
  return (
    <PressableScale
      accessibilityLabel="Back to markets"
      accessibilityRole="button"
      hitSlop={(layout.minTouchTarget - BACK_SIZE) / 2}
      onPress={() => router.back()}
      style={styles.back}
    >
      <Svg height={18} viewBox="0 0 24 24" width={18}>
        <Path d="M14.5 5 7.5 12l7 7" fill="none" stroke={colors.textPrimary} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} />
      </Svg>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: {
    width: BACK_SIZE,
    height: BACK_SIZE,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  // 14.62:1 on the page.
  pair: { ...typography.rowLabel, flexShrink: 1, color: colors.textPrimary },
  // The leverage as the violet chip tone: violet ink on its pale fill, 7.02:1.
  leverage: {
    flexShrink: 0,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: light.filterTone.violet.fill,
  },
  leverageText: { ...typography.eyebrow, letterSpacing: 0, color: light.filterTone.violet.ink },
});
