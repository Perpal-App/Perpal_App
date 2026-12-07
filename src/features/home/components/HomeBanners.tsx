import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { PressableScale } from '@/components/ui/PressableScale';
import { HOME_BANNERS, type HomeBanner } from '@/features/home/components/bannerContent';
import { LoopCarousel } from '@/features/home/components/LoopCarousel';
import { showAppToast } from '@/storage/appToast';
import { light, radii, spacing, typography } from '@/theme/tokens';

/** The lesson's object: large enough to read as the card's picture beside a two-line headline. */
const ICON = 80;

/**
 * Home's lesson banners, on the shared looping carousel (`LoopCarousel`): the upcoming lessons, each a
 * flat pastel face with nothing drawn on it, the lesson's 3D object at the right, an eyebrow, a large
 * headline and one line, every banner the same size.
 */
export function HomeBanners({ gutter }: { readonly gutter: number }) {
  return (
    <LoopCarousel
      accessibilityLabel="Lessons"
      gutter={gutter}
      items={HOME_BANNERS}
      keyOf={(banner) => banner.id}
      renderItem={(banner, hold) => (
        <BannerCard
          banner={banner}
          onPress={() => {
            hold();
            showAppToast({ outcome: 'info', message: 'Lessons are coming soon' });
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
      accessibilityHint="This lesson is not out yet"
      accessibilityLabel={`${banner.chip}. ${banner.title}. ${banner.body}`}
      accessibilityRole="button"
      onPress={onPress}
      pressedScale={0.98}
      style={[styles.card, { backgroundColor: tone.face }]}
    >
      <View style={styles.copy}>
        <View style={styles.chip}>
          <Text style={[styles.chipText, { color: tone.ink }]}>{banner.chip}</Text>
        </View>
        <Text style={[styles.title, { color: tone.ink }]}>{banner.title}</Text>
        <Text style={[styles.body, { color: tone.body }]}>{banner.body}</Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.art}>
        <Icon3D name={banner.icon} size={ICON} />
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Flat: one pastel face, no lip, no border, no shadow. The large 32 corner on a continuous curve (a
  // squircle, the way iOS draws it), so the card reads soft and whole. 24 at the sides and 28 above and
  // below; the copy and the object side by side, centred on the card's height. It fills its slot, so all banners share one height: at least 200, more if
  // a larger text size needs it.
  card: {
    flexGrow: 1,
    minHeight: 200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl + spacing.xxs,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
  },
  // The copy takes the room left of the object. 16 under the eyebrow, 8 between the headline and its line,
  // so the headline groups with what it says rather than with the tag.
  copy: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  // The object at its own size, centred on the card's height, 16 clear of the copy.
  art: { width: ICON, height: ICON },
  // A flat white tag with the card's corner nested in it (12, a soft rounded rectangle rather than a
  // pill), the eyebrow in the banner's ink (14.9, 11.6, 12.1 on white).
  chip: {
    marginBottom: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: spacing.sm,
    borderCurve: 'continuous',
    backgroundColor: light.textOnSolid,
  },
  chipText: typography.bannerChip,
  title: typography.bannerTitle,
  body: { ...typography.bannerBody, marginTop: spacing.xs },
});
