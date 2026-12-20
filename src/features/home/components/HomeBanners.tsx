import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { memo, useMemo } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { HOME_BANNERS, liveBanners, type HomeBanner } from '@/features/home/components/bannerContent';
import { LoopCarousel } from '@/features/home/components/LoopCarousel';
import { PERPS_ARENA_ROUTE, useArenaActivity } from '@/features/perps-arena/public';
import { showAppToast } from '@/storage/appToast';
import type { MarketBriefing } from '@/integrations/market-data/marketBriefing';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

/** The headline grows with the system text size only this far, so `FitText` can always fit it on its line. */
const TITLE_CAP = textCap(1.15);
const BODY_CAP = textCap(1.2);
const TAG_CAP = textCap(1.1);
/** Windows narrower than this (real dp, not scaled) draw the object smaller, so the copy keeps its width. */
const ART_COMPACT_BELOW = 380;
const ICON_COMPACT = dp(52);
/** The lesson's object: the card's picture, sized to sit beside the copy without crowding it. */
const ICON = dp(64);
/**
 * Every banner keeps one shape on every phone: its height at least its width over this (a 360dp phone and a
 * tablet's column both get an 11:5 card), so it is never a tall block on a narrow screen or a strip on a
 * wide one. It still grows past that when a larger text size needs the room.
 */
const ASPECT = 2.2;

/**
 * Home's banners, on the shared looping carousel (`LoopCarousel`): the Arena and lessons first, then what is
 * live in the briefing (the next U.S. release, and the tokens the news is about most). Each a flat pastel
 * face with nothing drawn on it, its 3D object at the right, two tags, a one-line headline and two lines
 * under it, every banner the same size. A lesson says it is coming soon; the release opens the events
 * timeline; a topic opens the news.
 */
export const HomeBanners = memo(function HomeBanners({ briefing, gutter }: {
  readonly briefing: MarketBriefing | null;
  readonly gutter: number;
}) {
  const router = useRouter();
  // The front card's width, as the carousel lays it out (the column less a gutter each side).
  const { width } = useWindowDimensions();
  const shape = useMemo(() => ({ minHeight: Math.round(Math.max(0, width - gutter * 2) / ASPECT) }), [gutter, width]);
  // On a narrow phone the object gives up room before the headline does.
  const art = width < ART_COMPACT_BELOW ? ICON_COMPACT : ICON;
  // Rebuilt only when the briefing changes (its countdown is the briefing's age, at most a few minutes).
  const arena = useArenaActivity();
  const items = useMemo(() => [
    ...HOME_BANNERS.map(item => item.action === 'perps-arena' && arena
      ? { ...item, status: 'Devnet', body: arena } : item),
    ...liveBanners(briefing, Date.now()),
  ], [arena, briefing]);
  return (
    <LoopCarousel
      accessibilityLabel="Highlights"
      dots={false}
      gutter={gutter}
      items={items}
      keyOf={(banner) => banner.id}
      renderItem={(banner, hold) => (
        <BannerCard
          art={art}
          banner={banner}
          shape={shape}
          onPress={() => {
            hold();
            if (banner.action === 'perps-arena') router.push(PERPS_ARENA_ROUTE);
            else if (banner.action === 'events') router.push({ pathname: '/news', params: { tab: 'events' } });
            else if (banner.action === 'news') router.push('/news');
            else showAppToast({ outcome: 'info', message: 'Lessons are coming soon' });
          }}
        />
      )}
    />
  );
});

/** One banner: a flat pastel face, the eyebrow, headline and line, and the lesson's 3D object at the right. */
function BannerCard({ art, banner, onPress, shape }: {
  readonly art: number;
  readonly banner: HomeBanner;
  readonly onPress: () => void;
  readonly shape: { readonly minHeight: number };
}) {
  const tone = light.banner[banner.tone];
  return (
    <PressableScale
      accessibilityHint={banner.action === 'perps-arena' ? 'Opens Perps Arena'
        : banner.action === 'soon' ? 'This lesson is not out yet'
          : banner.action === 'events' ? 'Opens the events timeline' : 'Opens the news'}
      accessibilityLabel={`${banner.chip}, ${banner.status}. ${banner.title}. ${banner.body}`}
      accessibilityRole="button"
      onPress={onPress}
      pressedScale={0.98}
      style={[styles.card, shape, { backgroundColor: tone.face }]}
    >
      <View style={styles.copy}>
        {/* Two tags on one line: which lesson, on white in the banner's ink, and where it stands, solid in
            that ink with white words. */}
        <View style={styles.tags}>
          <View style={styles.chip}>
            <Text maxFontSizeMultiplier={TAG_CAP} numberOfLines={1} style={[styles.chipText, { color: tone.ink }]}>{banner.chip}</Text>
          </View>
          <View style={[styles.status, { backgroundColor: tone.ink }]}>
            <Ionicons color={light.textOnSolid} name={banner.action === 'news' ? 'newspaper-outline' : 'time-outline'} size={dp(12)} />
            <Text maxFontSizeMultiplier={TAG_CAP} numberOfLines={1} style={[styles.chipText, styles.statusText]}>{banner.status}</Text>
          </View>
        </View>
        {/* A headline that fits its line (it shrinks up to a fifth on a narrow phone or at a large text size,
            never cropped), and a line under it that wraps to two. Every banner the same shape. */}
        <FitText maxFontSizeMultiplier={TITLE_CAP} minScale={0.78} style={[styles.title, { color: tone.ink }]}>{banner.title}</FitText>
        <Text maxFontSizeMultiplier={BODY_CAP} numberOfLines={2} style={[styles.body, { color: tone.body }]}>{banner.body}</Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.art, { width: art, height: art }]}>
        <Icon3D name={banner.icon} size={art} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Flat: one pastel face, no lip, no border, no shadow, the large 32 corner on a continuous curve. 20 all
  // round; the copy and the object side by side, centred on the card's height. It fills its slot, so all
  // banners share one height: the 11:5 shape, more if a larger text size needs it.
  card: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
  },
  // The copy takes the room left of the object. 16 under the eyebrow, 8 between the headline and its line,
  // so the headline groups with what it says rather than with the tag.
  copy: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  // The object at its own size, centred on the card's height, 16 clear of the copy.
  art: { flexShrink: 0 },
  // The tags, 6 apart, 12 above the headline.
  tags: { flexDirection: 'row', alignItems: 'center', gap: dp(6), marginBottom: spacing.sm },
  // A flat white tag, the lesson in the banner's ink (14.9, 11.6, 12.1 on white).
  chip: {
    flexShrink: 0,
    paddingHorizontal: spacing.sm,
    paddingVertical: dp(5),
    borderRadius: radii.pill,
    backgroundColor: light.textOnSolid,
  },
  // The status, solid in the banner's ink with white words (14.9, 11.6, 12.1).
  status: {
    flexShrink: 0,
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
  body: { ...typography.bannerBody, marginTop: spacing.xxs },
});
