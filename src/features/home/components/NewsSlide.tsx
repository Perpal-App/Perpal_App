import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import {
  NewsArticleImage, NewsTokenRow, formatArticleDate, openNewsLink, presentNewsTokens,
} from '@/features/home/components/NewsArticleCard';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/**
 * One story on Home's news carousel, flat like the banners: a white face with the big 32 corner, the
 * picture inset in it with the corner nested (24), the headline and its source and time, and the tokens it
 * names in one row at the foot (`NewsTokenRow`, shared with the news list), so every card in the row lines
 * them up.
 */
export const NewsSlide = memo(function NewsSlide({ article, loadImage, onOpen }: {
  readonly article: MarketNewsArticle;
  readonly loadImage: boolean;
  readonly onOpen: () => void;
}) {
  const tokens = presentNewsTokens(article.relatedTokens);
  return (
    <PressableScale
      accessibilityHint="Opens the full story"
      accessibilityLabel={[article.headline, article.source, ...tokens.map(({ label }) => label)].join(', ')}
      accessibilityRole="button"
      onPress={() => {
        onOpen();
        void openNewsLink(article.url);
      }}
      pressedScale={0.98}
      style={styles.card}
    >
      <NewsArticleImage imageUrl={article.imageUrl} loadImage={loadImage} style={styles.image} />
      <View style={styles.body}>
        <View style={styles.copy}>
          <Text numberOfLines={3} style={styles.title}>{article.headline}</Text>
          <Text numberOfLines={1} style={styles.meta}>{`${article.source} · ${formatArticleDate(article.publishedAtMs)}`}</Text>
        </View>
        <NewsTokenRow tokens={tokens} />
      </View>
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  // Flat: one white face on the page, no edge, no lip, no shadow, the 32 corner, 8 in around the picture.
  card: {
    flexGrow: 1,
    padding: spacing.xs,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  // The picture inset, its corner nested in the card's (32 less the 8 inset is 24), a wide 2:1 frame.
  image: { aspectRatio: 2, borderRadius: radii.lg, borderCurve: 'continuous' },
  // The words, 12 in from the card's own 8 (20 from its edge), and the tokens pushed to the foot.
  body: { flexGrow: 1, justifyContent: 'space-between', gap: spacing.sm, padding: spacing.sm },
  copy: { minWidth: 0, gap: spacing.xxs },
  // Poppins SemiBold 17, 16.9:1 on white; the source and time in the secondary ink, 7.9:1.
  title: { ...typography.newsTitle, color: colors.textPrimary },
  meta: { ...typography.newsMeta, color: colors.textSecondary },
});
