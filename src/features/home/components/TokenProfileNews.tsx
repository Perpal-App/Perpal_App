import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { NewsArticleCard } from '@/features/home/components/NewsArticleCard';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { fetchSwapTokenNews } from '@/integrations/solana/swapTokenCatalog';
import { colors, spacing, typography } from '@/theme/tokens';

export function TokenProfileNews({ coinId, origin }: { readonly coinId: string; readonly origin: string }) {
  const [news, setNews] = useState<readonly MarketNewsArticle[] | null>(null);
  const [failed, setFailed] = useState(false);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void fetchSwapTokenNews(origin, coinId, controller.signal).then((articles) => {
      if (controller.signal.aborted) return;
      setNews(articles);
      setFailed(false);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [coinId, origin]));

  if (news === null && !failed) return null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>Related news · CoinGecko</Text>
      {news !== null && news.length > 0 ? news.map((article) => (
        <NewsArticleCard article={article} key={article.url} />
      )) : (
        <Text accessibilityLiveRegion="polite" style={styles.message}>
          {failed ? 'News is temporarily unavailable.' : 'No coverage in the last 30 days.'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  title: { ...typography.moodLabel, paddingHorizontal: spacing.xxs, color: colors.textPrimary },
  message: { ...typography.bodyCompact, paddingHorizontal: spacing.xxs, color: colors.textSecondary },
});
