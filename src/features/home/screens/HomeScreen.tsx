import { useRouter, type Href } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { avatarForAddress } from '@/components/brand/catAvatars';
import { AppScreen } from '@/components/layout/AppScreen';
import { layoutMorph } from '@/components/motion/layoutMorph';
import { RiseInView } from '@/components/motion/RiseInView';
import { PressableScale } from '@/components/ui/PressableScale';
import { readAppConfig } from '@/config/appConfig';
import { SearchLauncher } from '@/components/ui/SearchField';
import { formatSignedBpsPercent } from '@/domain/money/amount';
import { EventsRow, nextEvent } from '@/features/home/components/EventsRow';
import { MarketMoodRow, hasMarketMood } from '@/features/home/components/MarketMoodRow';
import { usePublishMarketMood } from '@/features/home/hooks/marketMoodStore';
import { HomeBanners } from '@/features/home/components/HomeBanners';
import { searchHints } from '@/features/home/components/searchHints';
import { MarketTilesSection, type MoverEntry } from '@/features/home/components/MarketTilesSection';
import { MarketNewsSection } from '@/features/home/components/MarketNewsSection';
import { NotificationsPanel } from '@/features/home/components/NotificationsPanel';
import { useFearGreed } from '@/features/home/hooks/useFearGreed';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { usePhoenixMarkets } from '@/features/trade/hooks/usePhoenixMarkets';
import { usePrivyAuth } from '@/integrations/privy/usePrivyAuth';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { colors, layout, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The avatar disc, matched to the bell's touch target so the header's two ends are the same size. */
const AVATAR_SIZE = layout.minTouchTarget;

/**
 * The account overview, news, and a short read on what moved in the venue.
 */
export function HomeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  // A narrow window buys width back from the margin, not from the content (`layout.compactWidth`).
  const gutter = width < layout.compactWidth ? layout.screenPaddingCompact : layout.screenPadding;
  const inset = useMemo(() => ({ paddingHorizontal: gutter }), [gutter]);
  const config = readAppConfig();
  const mainWallet = useWalletProvisioning();
  const Avatar = avatarForAddress(mainWallet.embeddedWalletAddress);
  const name = usePrivyAuth().profile.name?.trim() || null;
  const venue = usePhoenixMarkets(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    config.ok ? config.value.perps.phoenixAssetOrigin : '',
    config.ok ? config.value.perps.phoenixWsOrigin : '',
  );
  const fearGreed = useFearGreed(config.ok ? config.value.api.fearGreedUrl : '');
  // Shared with the full card, which rises in the tab shell's card host.
  usePublishMarketMood(fearGreed);
  const briefing = useMarketBriefing(
    config.ok ? config.value.api.marketBriefingUrl : '',
  );
  const mainWalletPending = mainWallet.status === 'provisioning';

  // Indexed, not scanned. Every price message hands back a new snapshot array, so this
  // runs at socket tick rate — and a `find` per market made that a full pass over the
  // catalog for every market in it. One Map turns the whole join linear.
  const ranked = useMemo<readonly MoverEntry[]>(() => {
    const byRef = new Map(venue.snapshots.map((snapshot) => [snapshot.venueRef, snapshot]));

    return venue.markets
      .flatMap((market) => {
        const snapshot = byRef.get(market.venueRef);
        return snapshot === undefined ? [] : [{ market, snapshot }];
      })
      .sort((left, right) => right.snapshot.change24hBps - left.snapshot.change24hBps);
  }, [venue.markets, venue.snapshots]);

  // The two ends of the ranking, for the notification summaries only — the movers section
  // slices its own lists. Guarded on length, because with a single market in the catalog the
  // best and worst performer are the same row and reporting it twice would be a lie.
  // The search bar's turning suggestions, rebuilt only when a coin's logo first arrives.
  const btcLogo = venue.markets.find((market) => market.baseAsset === 'BTC')?.iconUrl ?? '';
  const ethLogo = venue.markets.find((market) => market.baseAsset === 'ETH')?.iconUrl ?? '';
  const hints = useMemo(() => searchHints(new Map([['BTC', btcLogo], ['ETH', ethLogo]])), [btcLogo, ethLogo]);
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const pending = ranked.length === 0;
  // Stable while the figures are, so the panel's store is not woken on every price batch.
  const gainerText = best === undefined ? null : `${best.market.baseAsset} ${formatSignedBpsPercent(best.snapshot.change24hBps)}`;
  const loserText = worst === undefined ? null : `${worst.market.baseAsset} ${formatSignedBpsPercent(worst.snapshot.change24hBps)}`;
  const gainerIcon = best?.market.iconUrl || null;
  const loserIcon = worst?.market.iconUrl || null;
  const gainerPulse = useMemo(() => (gainerText === null ? null : { text: gainerText, iconUrl: gainerIcon }), [gainerIcon, gainerText]);
  const loserPulse = useMemo(() => (loserText === null ? null : { text: loserText, iconUrl: loserIcon }), [loserIcon, loserText]);

  // Stable, so the movers rows are not handed a new callback on every price batch.
  const openMarket = useCallback(
    (venueRef: string) => router.push({
      pathname: '/market/[venueRef]',
      params: { venueRef },
    }),
    [router],
  );

  return (
    // The gutter is each section's own, not the column's, so the banners can run to the screen's edges
    // and use it (no negative margins anywhere).
    <AppScreen contentContainerStyle={styles.content}>
      <RiseInView style={[styles.header, inset]}>
        <View style={styles.identity}>
          {/* Assigned from the wallet address, so a given wallet always wears the same face. */}
          <View accessibilityElementsHidden style={styles.avatar}>
            <Avatar size={AVATAR_SIZE} />
          </View>
          <View style={styles.headingCopy}>
            <Text accessibilityRole="header" style={styles.greeting}>
              {greeting()}
            </Text>
            {/* The reader's name under the greeting, as on Profile; left out while there is none. */}
            {name === null ? null : <Text numberOfLines={1} style={styles.name}>{name}</Text>}
            {/* Shown only when there is something to do: the address itself is not. */}
            {mainWallet.embeddedWalletAddress === null && !mainWalletPending ? (
              <PressableScale
                accessibilityRole="button"
                onPress={() => void mainWallet.retry()}
              >
                <Text style={styles.walletAction}>Restore access</Text>
              </PressableScale>
            ) : null}
          </View>
        </View>
        <NotificationsPanel
          latestNews={briefing.data?.news.find((article) =>
            article.category === 'perps' || article.category === 'crypto')
            ?? briefing.data?.news[0]
            ?? null}
          topGainer={gainerPulse}
          topLoser={loserPulse}
        />
      </RiseInView>

      <View style={inset}>
        <SearchLauncher hints={hints} onPress={() => router.push('/search' as Href)} />
      </View>

      {/* The banners first under the header: the upcoming lessons, then what the app can do. */}
      <RiseInView delay={motion.rise.stagger} layout={layoutMorph()}>
        <HomeBanners briefing={briefing.data} gutter={gutter} />
      </RiseInView>
      {/* Two minimal rows held together, 8 apart: Fear & Greed, which opens into the full reading, and the
          next U.S. release, which opens the events timeline. Each is left out when it has nothing, and the
          pair (gap and all) when neither has, so Home never shows a failure. */}
      {hasMarketMood(fearGreed) || nextEvent(briefing.data?.events, Date.now()) !== null ? (
        <RiseInView delay={motion.rise.stagger * 2} layout={layoutMorph()} style={[inset, styles.pulse]}>
          {hasMarketMood(fearGreed) ? <MarketMoodRow {...fearGreed} /> : null}
          {briefing.data === null ? null : <EventsRow events={briefing.data.events} />}
        </RiseInView>
      ) : null}
      {/* Runs to the screen's edges: the tiles pad themselves onto the gutter. */}
      <RiseInView delay={motion.rise.stagger * 3} layout={layoutMorph()}>
        <MarketTilesSection entries={ranked} gutter={gutter} onSelect={openMarket} pending={pending} />
      </RiseInView>
      {/* Runs to the screen's edges, as the banners do: the carousel pads itself onto the gutter. */}
      <RiseInView delay={motion.rise.stagger * 4} layout={layoutMorph()}>
        <MarketNewsSection {...briefing} gutter={gutter} />
      </RiseInView>

      {/* Every section below the header carries the same layout spring, and it has to be every one
          of them. Reanimated animates the frame of the view the prop is on and nothing else — a
          section further down is placed at its final position on the frame after the change — so
          animating only the box that resized leaves all of its neighbours snapping around it. That
          was the rough shift: the movers list grew smoothly while the news below it jumped. Shared
          physics matters for the same reason; two springs at different rates visibly come apart. */}

      {/* Each section rises a beat after the one above: one short cascade down the screen. */}


    </AppScreen>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingTop: spacing.md,
    // The floating bar draws over this screen, so the last row buys its own room.
    paddingBottom: TAB_BAR_CLEARANCE,
    // 24 between the screen's sections, on the 8pt grid.
    gap: spacing.xl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  identity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // Solid surface, no gradient or glass: the home screen is a plain background awaiting its revamp.
  // Clipped, because the figures are drawn square and rely on the caller to crop them.
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  // Centred on the avatar; wraps rather than truncating at large text sizes.
  headingCopy: { flex: 1, minWidth: 0, justifyContent: 'center', alignItems: 'flex-start', gap: dp(2) },
  // The screen's title: the brand face, bold, one line on any phone at default text size.
  // Fear & Greed and the next release, one group.
  pulse: { gap: spacing.xs },
  greeting: { ...typography.greeting, flexShrink: 1, color: colors.textPrimary },
  // Poppins Medium 13 in the secondary ink, 6.8:1 on the page.
  name: { ...typography.progressLabel, flexShrink: 1, color: colors.textSecondary },
  walletAction: { ...typography.label, color: colors.accentSoft },
});
