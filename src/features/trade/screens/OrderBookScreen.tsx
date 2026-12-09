import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Skeleton } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { RiseInView } from '@/components/motion/RiseInView';
import { readAppConfig } from '@/config/appConfig';
import { MarketDetailHeader, MarketDetailHeaderSkeleton } from '@/features/trade/components/MarketDetailHeader';
import { orderBookTableHeight } from '@/features/trade/components/OrderBookTable';
import { PhoenixDepthPanel } from '@/features/trade/components/PhoenixDepthPanel';
import { usePhoenixMarkets } from '@/features/trade/hooks/usePhoenixMarkets';
import { layout, motion, spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The ladder's levels per side on the full-width book (`PhoenixDepthPanel`'s `full`). */
const BOOK_DEPTH = 12;
/** The title row above the ladder, so the placeholder is the book's height. */
const BOOK_CHROME = dp(56);

/**
 * A market's live order book on its own screen, pushed from the book in the market header, so the
 * market screen stays about its price and the book gets the whole page. Laid straight on the page, not
 * in a card. It arrives the way every screen here does: the push zooms it in, then the header, the
 * heading and the ladder rise in a short stagger; the depth bars sweep in and glide as the book moves.
 */
export function OrderBookScreen() {
  const params = useLocalSearchParams<{ venueRef?: string | string[] }>();
  const venueRef = (Array.isArray(params.venueRef) ? params.venueRef[0] : params.venueRef) ?? '';
  const router = useRouter();
  const config = readAppConfig();
  const perps = config.ok ? config.value.perps : null;
  const venue = usePhoenixMarkets(perps?.phoenixApiOrigin ?? '', perps?.phoenixAssetOrigin ?? '', perps?.phoenixWsOrigin ?? '');
  const market = useMemo(() => venue.markets.find((candidate) => candidate.venueRef === venueRef), [venue.markets, venueRef]);

  if (config.ok && market === undefined && venue.status !== 'ready') {
    return (
      <AppScreen contentContainerStyle={styles.content}>
        <View style={styles.gutter}>
          <MarketDetailHeaderSkeleton />
        </View>
        <Skeleton height={orderBookTableHeight(BOOK_DEPTH) + BOOK_CHROME} radius={0} />
      </AppScreen>
    );
  }
  if (market === undefined || !config.ok) {
    return (
      <AppScreen contentContainerStyle={styles.centered}>
        <EmptyState
          action={{ label: 'Back to markets', onPress: () => router.replace('/(tabs)/trade') }}
          message="This Phoenix market is not present in the current public catalog."
          title="Market not found"
        />
      </AppScreen>
    );
  }
  return (
    <AppScreen contentContainerStyle={styles.content}>
      <View style={styles.gutter}>
        <MarketDetailHeader backLabel="Back to market" market={market} />
      </View>
      <RiseInView delay={motion.rise.stagger}>
        <PhoenixDepthPanel
          apiOrigin={config.value.perps.phoenixApiOrigin}
          layout="page"
          symbol={market.venueRef}
          tickSize={market.tickSize}
          wsOrigin={config.value.perps.phoenixWsOrigin}
        />
      </RiseInView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  // No side padding: the ladder runs the full width of the screen, its rows taking their own 16pt
  // inset. The header keeps the market screen's gutter, so it lands where it was on that screen.
  content: {
    width: '100%',
    maxWidth: dp(820),
    alignSelf: 'center',
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
    gap: spacing.sm,
  },
  gutter: { paddingHorizontal: layout.screenPaddingCompact },
  centered: { flexGrow: 1, justifyContent: 'center' },
});
