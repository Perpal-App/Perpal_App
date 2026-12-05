import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { readAppConfig } from '@/config/appConfig';
import {
  formatArticleDate, NewsArticleImage, NewsDataCredit, openNewsLink,
} from '@/features/home/components/NewsArticleCard';
import { NewsCoinContext } from '@/features/home/components/NewsCoinContext';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { isNewsHistoryCoin } from '@/integrations/market-data/goalHistoryProtocol';
import { hasCoinGeckoNewsData } from '@/integrations/market-data/marketBriefing';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

export function NewsArticleScreen() {
  const { story } = useLocalSearchParams<{ story?: string }>();
  const config = readAppConfig();
  const gutter = useContentGutter();
  const { data, status } = useMarketBriefing(config.ok ? config.value.api.marketBriefingUrl : '');
  const article = data?.news.find((item) => item.url === story);
  const coin = article?.relatedTokens.map(({ id }) => id).find(isNewsHistoryCoin);

  return (
    <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
      <NewsScreenHeader fallback="/news" title="Article" />
      {article === undefined ? (
        data === null && config.ok && typeof story === 'string' && status !== 'error'
          ? <SkeletonText role="label" width="85%" />
          : <Text style={styles.note}>This article is unavailable in the current feed.</Text>
      ) : (
        <>
          <NewsArticleImage imageUrl={article.imageUrl} style={styles.cover} />
          <View style={styles.body}>
            <Text accessibilityRole="header" style={styles.headline}>{article.headline}</Text>
            <Text style={styles.note}>{article.source} · {formatArticleDate(article.publishedAtMs)}</Text>
            {article.author === null ? null : <Text style={styles.note}>{article.author}</Text>}
            {article.summary === null ? null : <Text style={styles.summary}>{article.summary}</Text>}
            <ChunkyButton label="Read full article" onPress={() => void openNewsLink(article.url)} variant="neutral" />
          </View>
          {coin !== undefined && config.ok ? <NewsCoinContext key={coin} coin={coin} origin={config.value.api.origin} /> : null}
          {hasCoinGeckoNewsData(article) ? <NewsDataCredit /> : null}
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center', paddingBottom: spacing.xl, gap: spacing.md },
  cover: { borderRadius: radii.panel, overflow: 'hidden' },
  body: { gap: spacing.sm },
  headline: { ...interfaceType.largeTitle, color: light.text },
  note: { ...interfaceType.caption, color: light.textSecondary },
  summary: { ...interfaceType.body, color: light.text },
});
