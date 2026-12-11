import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { NewsArticleCard } from '@/features/home/components/NewsArticleCard';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { fetchSwapTokenNews } from '@/integrations/solana/swapTokenCatalog';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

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
      <View style={styles.titleLine}>
        <Text accessibilityRole="header" style={styles.title}>Related news</Text>
        {news !== null && news.length > 0 ? <CoinGeckoCredit align="end" /> : null}
      </View>
      {news !== null && news.length > 0 ? news.map((article) => (
        <NewsArticleCard article={article} key={article.url} />
      )) : (
        // A white card with the 3D newspaper, a short title and one line: never bare text on the page.
        <View accessibilityLiveRegion="polite" accessible style={styles.empty}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.mark}>
            <Icon3D name="news" size={dp(40)} />
          </View>
          <View style={styles.emptyText}>
            <Text style={styles.emptyTitle}>{failed ? 'News didn’t load' : 'No news yet'}</Text>
            <Text style={styles.emptyBody}>{failed ? 'Try again in a moment.' : 'Nothing written about it in the last 30 days.'}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  // "Related news" at the left, its credit at the right, on one line.
  titleLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, paddingHorizontal: spacing.xxs },
  title: { ...typography.moodLabel, color: colors.textPrimary },
  // The groups' white card: the 24 corner, 16 in, the mark beside its two lines.
  empty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  // The mark on a pale sky disc, so the card has a picture.
  mark: {
    width: dp(56),
    height: dp(56),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    backgroundColor: light.filterTone.sky.fill,
  },
  emptyText: { flex: 1, minWidth: 0, gap: dp(2) },
  // Semibold 15 in the primary ink (16.9:1 on white), the line under it in the secondary (5.9:1).
  emptyTitle: { ...typography.rowLabel, color: colors.textPrimary },
  emptyBody: { ...typography.bodyCompact, color: colors.textSecondary },
});
