import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { NewsArticleImage, formatArticleDate, presentNewsTokens } from '@/features/home/components/NewsArticleCard';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/** Chips that fit one row on a phone; the rest are counted in a last chip. */
const MAX_CHIPS = 3;

/**
 * One story on Home's news carousel, flat like the banners: a white face with the big 32 corner, the
 * picture inset in it with the corner nested (24), the headline and its source and time, and the tokens it
 * names at the foot, in one row, each a flat grey key with its ticker and its 24h move in green or red.
 * With one or two tokens the price is shown too; with more there is room only for the move. The tokens
 * always sit at the card's foot, so every card in the row lines them up.
 */
export function NewsSlide({ article, onOpen }: { readonly article: MarketNewsArticle; readonly onOpen: () => void }) {
  const router = useRouter();
  const tokens = presentNewsTokens(article.relatedTokens);
  const shown = tokens.slice(0, MAX_CHIPS);
  const more = tokens.length - shown.length;
  const withPrice = tokens.length <= 2;
  return (
    <PressableScale
      accessibilityHint="Opens the story"
      accessibilityLabel={[article.headline, article.source, ...tokens.map(({ label }) => label)].join(', ')}
      accessibilityRole="button"
      onPress={() => {
        onOpen();
        router.push({ pathname: '/news/article', params: { story: article.url } });
      }}
      pressedScale={0.98}
      style={styles.card}
    >
      <NewsArticleImage imageUrl={article.imageUrl} style={styles.image} />
      <View style={styles.body}>
        <View style={styles.copy}>
          <Text numberOfLines={3} style={styles.title}>{article.headline}</Text>
          <Text numberOfLines={1} style={styles.meta}>{`${article.source} · ${formatArticleDate(article.publishedAtMs)}`}</Text>
        </View>
        {shown.length === 0 ? null : (
          <View style={styles.tokens}>
            {shown.map((token) => (
              <View key={token.id} style={styles.chip}>
                <Text style={styles.ticker}>{token.symbol}</Text>
                {withPrice && token.price !== null ? <Text style={styles.price}>{token.price}</Text> : null}
                {token.move === null ? null : (
                  <Text style={[styles.move, token.change !== null && token.change < 0 ? styles.down : styles.up]}>{token.move}</Text>
                )}
              </View>
            ))}
            {more > 0 ? <View style={styles.chip}><Text style={styles.price}>{`+${more}`}</Text></View> : null}
          </View>
        )}
      </View>
    </PressableScale>
  );
}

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
  copy: { gap: spacing.xxs },
  // Poppins SemiBold 17, 16.9:1 on white; the source and time in the secondary ink, 7.9:1.
  title: { ...typography.newsTitle, color: colors.textPrimary },
  meta: { ...typography.newsMeta, color: colors.textSecondary },
  // One row, never wrapping, 8 between the keys.
  tokens: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, overflow: 'hidden' },
  // A flat grey key on the white card.
  chip: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + 2,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: light.newsChip,
  },
  // The ticker in the primary ink (15.2:1 on the key), the price in the secondary (7.0:1), the move in
  // green or red (6.3:1, 6.8:1), signed, so it never relies on colour.
  ticker: { ...typography.tileChip, color: colors.textPrimary },
  price: { ...typography.tileChip, color: colors.textSecondary },
  move: typography.tileChip,
  up: { color: light.tileGain },
  down: { color: light.tileLoss },
});
