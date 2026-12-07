import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { LoopCarousel } from '@/features/home/components/LoopCarousel';
import { NewsSlide } from '@/features/home/components/NewsSlide';
import type { MarketBriefingState } from '@/features/home/hooks/useMarketBriefing';
import { colors, interfaceType, light, motion, radii, spacing, typography } from '@/theme/tokens';

/** Stories in the carousel: enough to turn through, few enough to stay a glance. */
const STORIES = 6;

/**
 * Home's market news: the title and `All news`, then the latest crypto stories on the same looping
 * carousel as the lesson banners (`LoopCarousel`), turning by itself half a beat after them so the two
 * never move together. Stories with a picture and named tokens lead. The data credit lives on the news
 * list and each story, where the data is shown in full, not on Home's glance.
 */
export function MarketNewsSection({ data, gutter, status }: MarketBriefingState & { readonly gutter: number }) {
  const router = useRouter();
  const crypto = data?.news.filter(({ category }) => category === 'crypto' || category === 'us-crypto' || category === 'perps') ?? [];
  const rank = (article: (typeof crypto)[number]) => (article.imageUrl === null ? 2 : 0) + (article.relatedTokens.length === 0 ? 1 : 0);
  const stories = [...crypto].sort((a, b) => rank(a) - rank(b)).slice(0, STORIES);
  return (
    <View style={styles.section}>
      <View style={[styles.header, { paddingHorizontal: gutter }]}>
        <Text accessibilityRole="header" style={styles.title}>Market news</Text>
        {/* A flat white pill, as the filter pills are, with a forward arrow: it leads to the full list. */}
        <PressableScale
          accessibilityLabel="All news"
          accessibilityRole="link"
          hitSlop={4}
          onPress={() => router.push('/news')}
          pressedScale={0.96}
          style={styles.all}
        >
          <Text style={styles.link}>All news</Text>
          <Ionicons color={colors.textPrimary} name="arrow-forward" size={16} />
        </PressableScale>
      </View>
      {stories.length > 0 ? (
        <LoopCarousel
          accessibilityLabel="Market news"
          autoplayOffsetMs={motion.banner.autoplayMs / 2}
          dots={false}
          gutter={gutter}
          items={stories}
          keyOf={(article) => article.url}
          renderItem={(article, hold) => <NewsSlide article={article} onOpen={hold} />}
        />
      ) : status === 'error' || status === 'ready' ? (
        <Text style={[styles.note, { paddingHorizontal: gutter }]}>News is temporarily unavailable.</Text>
      ) : (
        <View style={{ paddingHorizontal: gutter }}>
          <SkeletonText role="label" width="85%" />
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  header: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  title: { ...typography.cardHeading, color: light.text },
  // 36 tall (44 to touch with its slop), 16 in, fully round, white on the grey page.
  all: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: light.pillOff,
  },
  // Poppins Medium 14, the pills' label, 16.9:1 on white.
  link: { ...typography.pillLabel, color: colors.textPrimary },
  note: { ...interfaceType.body, color: light.textSecondary },
});
