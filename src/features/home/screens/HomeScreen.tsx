import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { avatarForAddress } from '@/components/brand/catAvatars';
import { AppScreen } from '@/components/layout/AppScreen';
import { layoutMorph } from '@/components/motion/layoutMorph';
import { RiseInView } from '@/components/motion/RiseInView';
import { PressableScale } from '@/components/ui/PressableScale';
import { readAppConfig } from '@/config/appConfig';
import { LESSON_PROGRESS_PLACEHOLDER } from '@/domain/lessons/lessonProgress';
import { formatSignedBpsPercent } from '@/domain/money/amount';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { GoalCheckCard } from '@/features/goal-check/public';
import { AccountOverviewCard } from '@/features/home/components/AccountOverviewCard';
import { FearGreedCard } from '@/features/home/components/FearGreedCard';
import {
  MarketMoversSection,
  type MoverEntry,
} from '@/features/home/components/MarketMoversSection';
import { MarketNewsSection } from '@/features/home/components/MarketNewsSection';
import { NotificationsPanel } from '@/features/home/components/NotificationsPanel';
import { LessonProgress } from '@/features/home/components/LessonProgress';
import { useFearGreed } from '@/features/home/hooks/useFearGreed';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { usePhoenixMarkets } from '@/features/trade/hooks/usePhoenixMarkets';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { colors, layout, motion, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** The avatar disc, matched to the bell's touch target so the header's two ends are the same size. */
const AVATAR_SIZE = layout.minTouchTarget;

/**
 * The account overview, Goal Check, and a short read on what moved in the venue.
 */
export function HomeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  // A narrow window buys width back from the margin, not from the content (`layout.compactWidth`).
  const gutter = width < layout.compactWidth ? layout.screenPaddingCompact : layout.screenPadding;
  const config = readAppConfig();
  const mainWallet = useWalletProvisioning();
  const Avatar = avatarForAddress(mainWallet.embeddedWalletAddress);
  const tradingSession = useTradingSession();
  const venue = usePhoenixMarkets(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    config.ok ? config.value.perps.phoenixAssetOrigin : '',
    config.ok ? config.value.perps.phoenixWsOrigin : '',
  );
  const fearGreed = useFearGreed(config.ok ? config.value.api.fearGreedUrl : '');
  const briefing = useMarketBriefing(
    config.ok ? config.value.api.marketBriefingUrl : '',
  );
  const walletBalances = useWalletBalances({
    tradingAddress: tradingSession.address,
    mainAddress: mainWallet.embeddedWalletAddress,
    signer: tradingSession.signer,
  });
  const mainBalance = walletBalances.balances?.mainWallet ?? null;
  const portfolio = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    tradingSession.status === 'ready' ? tradingSession.mainWalletAddress : null,
  );
  const legacyPortfolio = usePhoenixPortfolio(
    config.ok ? config.value.perps.phoenixApiOrigin : '',
    tradingSession.status === 'ready' ? tradingSession.address : null,
  );
  const mainWalletPending = mainWallet.status === 'provisioning';
  const walletAction = tradingSession.status === 'inactive'
    ? { label: 'Finish trading setup', onPress: () => void tradingSession.activate() }
    : tradingSession.status === 'error'
      ? { label: 'Retry trading setup', onPress: tradingSession.retryRestore }
      : tradingSession.status === 'recovery-required'
        ? { label: 'Review account recovery', onPress: () => router.navigate('/account') }
        : null;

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
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const pending = ranked.length === 0;

  // Stable, so the movers rows are not handed a new callback on every price batch.
  const openMarket = useCallback(
    (venueRef: string) => router.push({
      pathname: '/market/[venueRef]',
      params: { venueRef },
    }),
    [router],
  );

  return (
    <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
      <RiseInView style={styles.header}>
        <View style={styles.identity}>
          {/* Assigned from the wallet address, so a given wallet always wears the same face. */}
          <View accessibilityElementsHidden style={styles.avatar}>
            <Avatar size={AVATAR_SIZE} />
          </View>
          <View style={styles.headingCopy}>
            <Text accessibilityRole="header" style={styles.greeting}>
              {greeting()}
            </Text>
            {/* Placeholder until lessons exist; wire to the lesson store then. */}
            <LessonProgress percent={LESSON_PROGRESS_PLACEHOLDER} />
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
          topGainer={best === undefined
            ? null
            : `${best.market.baseAsset} ${formatSignedBpsPercent(best.snapshot.change24hBps)}`}
          topLoser={worst === undefined
            ? null
            : `${worst.market.baseAsset} ${formatSignedBpsPercent(worst.snapshot.change24hBps)}`}
        />
      </RiseInView>

      {/* Every section below the header carries the same layout spring, and it has to be every one
          of them. Reanimated animates the frame of the view the prop is on and nothing else — a
          section further down is placed at its final position on the frame after the change — so
          animating only the box that resized leaves all of its neighbours snapping around it. That
          was the rough shift: the movers list grew smoothly while the news below it jumped. Shared
          physics matters for the same reason; two springs at different rates visibly come apart. */}
      <RiseInView delay={motion.rise.stagger} layout={layoutMorph()} style={styles.summary}>
        <AccountOverviewCard
          balances={walletBalances.balances}
          legacyPortfolio={legacyPortfolio.snapshot}
          portfolio={portfolio.snapshot}
          walletAction={walletAction}
        />
      </RiseInView>

      {config.ok ? (
        <RiseInView delay={motion.rise.stagger * 2} layout={layoutMorph()}>
          <GoalCheckCard
            gatewayOrigin={config.value.api.origin}
            key={mainWallet.embeddedWalletAddress ?? 'waiting-for-wallet'}
            wallet={mainBalance?.ownerAddress === mainWallet.embeddedWalletAddress ? mainBalance : null}
          />
        </RiseInView>
      ) : null}

      {/* Extra air either side of the sentiment block, which has no container of its own. */}
      <RiseInView
        delay={motion.rise.stagger * 2}
        layout={layoutMorph()}
        style={styles.sentiment}
      >
        <FearGreedCard {...fearGreed} />
      </RiseInView>

      <RiseInView delay={motion.rise.stagger * 3} layout={layoutMorph()}>
        <MarketMoversSection entries={ranked} onSelect={openMarket} pending={pending} />
      </RiseInView>

      {/* The events calendar lives inside this section now, as its "Events" tab — same
          briefing request, one heading. */}
      <RiseInView delay={motion.rise.stagger * 4} layout={layoutMorph()}>
        <MarketNewsSection {...briefing} />
      </RiseInView>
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
    gap: spacing.lg,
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
  headingCopy: { flex: 1, minWidth: 0, justifyContent: 'center', alignItems: 'flex-start', gap: 2 },
  // The screen's title: the brand face, bold, one line on any phone at default text size.
  greeting: { ...typography.greeting, flexShrink: 1, color: colors.textPrimary },
  walletAction: { ...typography.label, color: colors.accentSoft },
  summary: { width: '100%' },
  sentiment: { marginTop: spacing.xs, marginBottom: spacing.xs },
});
