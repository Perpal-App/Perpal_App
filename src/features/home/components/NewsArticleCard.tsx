import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { showAppToast } from '@/storage/appToast';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

const FALLBACK_ART = require('../../../../assets/mascot/perpal-cat-face.svg') as number;
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function NewsArticleCard({ article, featured = false }: {
  readonly article: MarketNewsArticle;
  readonly featured?: boolean;
}) {
  const router = useRouter();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${article.headline}, ${article.source}`}
      accessibilityHint="Opens article details"
      onPress={() => router.push({ pathname: '/news/article', params: { story: article.url } })}
      style={[styles.card, !featured && styles.row]}
    >
      <NewsArticleImage key={article.imageUrl ?? 'fallback'} imageUrl={article.imageUrl} thumbnail={!featured} />
      <View style={styles.copy}>
        <Text style={featured ? styles.featureHeadline : styles.headline}>{article.headline}</Text>
        <Text style={styles.meta}>{article.source} · {formatArticleDate(article.publishedAtMs)}</Text>
      </View>
    </PressableScale>
  );
}

export function NewsArticleImage({ imageUrl, thumbnail = false }: {
  readonly imageUrl: string | null;
  readonly thumbnail?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const cover = imageUrl !== null && imageUrl !== failedUrl ? imageUrl : null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.image, thumbnail ? styles.thumbnail : styles.cover]}
    >
      <Image
        cachePolicy="disk"
        contentFit={cover === null ? 'contain' : 'cover'}
        onError={() => setFailedUrl(imageUrl)}
        recyclingKey={cover ?? 'perpal-news'}
        source={cover ?? FALLBACK_ART}
        style={cover === null ? styles.fallbackArt : StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function NewsDataCredit() {
  return (
    <PressableScale accessibilityRole="link" onPress={() => void openNewsLink(COINGECKO_ATTRIBUTION_URL)} style={styles.credit}>
      <Text style={styles.link}>Data provided by CoinGecko</Text>
    </PressableScale>
  );
}

export function formatArticleDate(publishedAtMs: number): string {
  return DATE_FORMAT.format(publishedAtMs);
}

export async function openNewsLink(url: string): Promise<void> {
  try {
    await openBrowserAsync(url);
  } catch {
    showAppToast({ outcome: 'error', message: 'Couldn’t open the page.' });
  }
}

const styles = StyleSheet.create({
  card: { backgroundColor: light.sheet, borderRadius: radii.panel, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.sm },
  copy: { flex: 1, gap: spacing.xs, padding: spacing.md },
  headline: { ...interfaceType.cardTitle, color: light.text },
  featureHeadline: { ...interfaceType.title, color: light.text },
  meta: { ...interfaceType.caption, color: light.textSecondary },
  image: { backgroundColor: light.canvas, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  cover: { width: '100%', aspectRatio: 16 / 9 },
  thumbnail: { width: spacing.xxl * 2, aspectRatio: 1, borderRadius: radii.md },
  fallbackArt: { width: '66%', height: '66%' },
  credit: { alignSelf: 'flex-start', minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.caption, color: light.link },
});
