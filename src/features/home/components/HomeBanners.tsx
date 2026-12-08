import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { PressableScale } from '@/components/ui/PressableScale';
import { HOME_BANNERS, liveBanners, type HomeBanner } from '@/features/home/components/bannerContent';
import { LoopCarousel } from '@/features/home/components/LoopCarousel';
import { showAppToast } from '@/storage/appToast';
import type { MarketBriefing } from '@/integrations/market-data/marketBriefing';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The lesson's object: large enough to read as the card's picture beside a two-line headline. */
const ICON = dp(80);

/**
 * Home's banners, on the shared looping carousel (`LoopCarousel`): the upcoming lessons first, then what is
 * live in the briefing (the next U.S. release, and the tokens the news is about most). Each a flat pastel
 * face with nothing drawn on it, its 3D object at the right, two tags, a one-line headline and two lines
 * under it, every banner the same size. A lesson says it is coming soon; the release opens the events
 * timeline; a topic opens the news.
 */
export function HomeBanners({ briefing, gutter }: { readonly briefing: MarketBriefing | null; readonly gutter: number }) {
  const router = useRouter();
  // Rebuilt only when the briefing changes (its countdown is the briefing's age, at most a few minutes).
  const items = useMemo(() => [...HOME_BANNERS, ...liveBanners(briefing, Date.now())], [briefing]);
  return (
    <LoopCarousel
      accessibilityLabel="Highlights"
      dots={false}
      gutter={gutter}
      items={items}
      keyOf={(banner) => banner.id}
      renderItem={(banner, hold) => (
        <BannerCard
          banner={banner}
          onPress={() => {
            hold();
            if (banner.action === 'events') router.push({ pathname: '/news', params: { tab: 'events' } });
            else if (banner.action === 'news') router.push('/news');
            else showAppToast({ outcome: 'info', message: 'Lessons are coming soon' });
          }}
        />
      )}
    />
  );
}

/** One banner: a flat pastel face, the eyebrow, headline and line, and the lesson's 3D object at the right. */
function BannerCard({ banner, onPress }: { readonly banner: HomeBanner; readonly onPress: () => void }) {
  const tone = light.banner[banner.tone];
  return (
    <PressableScale
      accessibilityHint={banner.action === 'soon' ? 'This lesson is not out yet' : banner.action === 'events' ? 'Opens the events timeline' : 'Opens the news'}
      accessibilityLabel={`${banner.chip}, ${banner.status}. ${banner.title}. ${banner.body}`}
      accessibilityRole="button"
      onPress={onPress}
      pressedScale={0.98}
      style={[styles.card, { backgroundColor: tone.face }]}
    >
      <View style={styles.copy}>
        {/* Two tags on one line: which lesson, on white in the banner's ink, and where it stands, solid in
            that ink with white words. */}
        <View style={styles.tags}>
          <View style={styles.chip}>
            <Text style={[styles.chipText, { color: tone.ink }]}>{banner.chip}</Text>
          </View>
          <View style={[styles.status, { backgroundColor: tone.ink }]}>
            <Ionicons color={light.textOnSolid} name={banner.action === 'news' ? 'newspaper-outline' : 'time-outline'} size={dp(12)} />
            <Text style={[styles.chipText, styles.statusText]}>{banner.status}</Text>
          </View>
        </View>
        {/* One line and two: every banner the same shape, live headlines ending in an ellipsis past two. */}
        <Text numberOfLines={1} style={[styles.title, { color: tone.ink }]}>{banner.title}</Text>
        <Text numberOfLines={2} style={[styles.body, { color: tone.body }]}>{banner.body}</Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.art}>
        <Icon3D name={banner.icon} size={ICON} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Flat: one pastel face, no lip, no border, no shadow, the large 32 corner on a continuous curve. 24 all
  // round; the copy and the object side by side, centred on the card's height. It fills its slot, so all
  // banners share one height: at least 176, more if a larger text size needs it.
  card: {
    flexGrow: 1,
    minHeight: dp(176),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
  },
  // The copy takes the room left of the object. 16 under the eyebrow, 8 between the headline and its line,
  // so the headline groups with what it says rather than with the tag.
  copy: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  // The object at its own size, centred on the card's height, 16 clear of the copy.
  art: { width: ICON, height: ICON },
  // The tags, 6 apart, 14 above the headline.
  tags: { flexDirection: 'row', alignItems: 'center', gap: dp(6), marginBottom: spacing.sm + dp(2) },
  // A flat white tag, the lesson in the banner's ink (14.9, 11.6, 12.1 on white).
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: dp(5),
    borderRadius: radii.pill,
    backgroundColor: light.textOnSolid,
  },
  // The status, solid in the banner's ink with white words (14.9, 11.6, 12.1).
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm - dp(2),
    paddingVertical: dp(5),
    borderRadius: radii.pill,
  },
  chipText: typography.bannerChip,
  statusText: { color: light.textOnSolid },
  // Poppins SemiBold 22 in the banner's ink (9.8, 8.8, 9.2); the line under it in the system face, medium,
  // in the banner's body ink (6.1, 5.4, 5.5), 6 below.
  title: typography.bannerTitle,
  body: { ...typography.bannerBody, marginTop: dp(6) },
});
