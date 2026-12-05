import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { NewsArticleCard, NewsDataCredit } from '@/features/home/components/NewsArticleCard';
import type { MarketBriefingState } from '@/features/home/hooks/useMarketBriefing';
import { hasCoinGeckoNewsData } from '@/integrations/market-data/marketBriefing';
import { interfaceType, layout, light, spacing, typography } from '@/theme/tokens';

export function MarketNewsSection({ data, status }: MarketBriefingState) {
  const router = useRouter();
  const cryptoNews = data?.news.filter(({ category }) => category === 'crypto' || category === 'us-crypto' || category === 'perps') ?? [];
  const article = cryptoNews.find(({ imageUrl, relatedTokens }) => imageUrl !== null && relatedTokens.length > 0)
    ?? cryptoNews.find(({ imageUrl }) => imageUrl !== null)
    ?? cryptoNews[0];

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Market news</Text>
        <PressableScale accessibilityRole="link" onPress={() => router.push('/news')} style={styles.all}>
          <Text style={styles.link}>All news</Text>
        </PressableScale>
      </View>
      {article !== undefined ? (
        <NewsArticleCard article={article} featured />
      ) : status === 'error' || status === 'ready' ? (
        <Text style={styles.note}>News is temporarily unavailable.</Text>
      ) : (
        <SkeletonText role="label" width="85%" />
      )}
      {article !== undefined && hasCoinGeckoNewsData(article) ? <NewsDataCredit /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  header: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  title: { ...typography.cardHeading, color: light.text },
  all: { minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.control, color: light.link },
  note: { ...interfaceType.body, color: light.textSecondary },
});
