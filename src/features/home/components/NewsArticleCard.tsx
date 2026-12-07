import { raisedCardSurface } from '@/components/ui/RaisedCard';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { formatCompactTokenPrice, formatSignedBpsPercent, parseAmount } from '@/domain/money/amount';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { NEWS_PRICE_DECIMALS, NEWS_PRICE_MAX_AGE_MS, type NewsToken } from '@/integrations/market-data/newsTokenProtocol';
import { showAppToast } from '@/storage/appToast';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function NewsArticleCard({ article, featured = false }: {
  readonly article: MarketNewsArticle;
  readonly featured?: boolean;
}) {
  const router = useRouter();
  const tokens = presentNewsTokens(article.relatedTokens);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[article.headline, article.source, ...tokens.map(({ label }) => label)].join(', ')}
      accessibilityHint="Opens article details"
      onPress={() => router.push({ pathname: '/news/article', params: { story: article.url } })}
      style={styles.card}
    >
      {featured ? <NewsArticleImage imageUrl={article.imageUrl} /> : null}
      <View style={styles.body}>
        <View style={styles.row}>
          {featured ? null : <NewsArticleImage imageUrl={article.imageUrl} thumbnail />}
          <View style={styles.copy}>
            <Text style={featured ? styles.featureHeadline : styles.headline}>{article.headline}</Text>
            <Text style={styles.meta}>{article.source} · {formatArticleDate(article.publishedAtMs)}</Text>
          </View>
        </View>
        <NewsTokenPills tokens={tokens} />
      </View>
    </PressableScale>
  );
}

export function NewsArticleImage({ imageUrl, thumbnail = false, style }: {
  readonly imageUrl: string | null;
  readonly thumbnail?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (imageUrl === null || imageUrl === failedUrl) return null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.image, thumbnail ? styles.thumbnail : styles.cover, style]}
    >
      <Image
        cachePolicy="disk"
        contentFit="cover"
        onError={() => setFailedUrl(imageUrl)}
        recyclingKey={imageUrl}
        source={{ uri: imageUrl }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function presentNewsTokens(tokens: readonly NewsToken[]) {
  const now = Date.now();
  return tokens.map((token) => {
    const fresh = token.observedAtMs !== null && now - token.observedAtMs < NEWS_PRICE_MAX_AGE_MS;
    const price = fresh && token.priceUsd !== null ? formatCompactTokenPrice(parseAmount(token.priceUsd, NEWS_PRICE_DECIMALS)) : null;
    const change = fresh && token.change24hBps !== null ? token.change24hBps : null;
    const move = change === null ? null : change === 0 ? '0.00%' : formatSignedBpsPercent(change).replace('-', '−');
    const label = [token.name, token.symbol, price, move === null ? null : `${move} in 24 hours`].filter(Boolean).join(', ');
    return { ...token, price, change, move, label };
  });
}

function NewsTokenPills({ tokens }: { readonly tokens: ReturnType<typeof presentNewsTokens> }) {
  if (tokens.length === 0) return null;
  return (
    <View style={styles.tokens}>
      {tokens.map(({ id, symbol, price, change, move }) => (
        <View key={id} style={styles.token}>
          <Text style={styles.symbol}>{symbol}</Text>
          {price === null ? null : <Text style={styles.figure}>{price}</Text>}
          {move === null ? null : (
            <Text style={[
              styles.figure,
              change !== null && change > 0 && styles.positive,
              change !== null && change < 0 && styles.negative,
            ]}>{move} 24h</Text>
          )}
        </View>
      ))}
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
  // The app's raised card (white face, grey edge, deeper lip), its image running to the edges.
  card: { ...raisedCardSurface, overflow: 'hidden' },
  body: { padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  headline: { ...interfaceType.cardTitle, color: light.text },
  featureHeadline: { ...interfaceType.title, color: light.text },
  meta: { ...interfaceType.caption, color: light.textSecondary },
  image: { backgroundColor: light.canvas, overflow: 'hidden' },
  cover: { width: '100%', aspectRatio: 16 / 9 },
  thumbnail: { width: spacing.xxl * 2, aspectRatio: 1, borderRadius: radii.md },
  tokens: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  token: {
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
    backgroundColor: light.canvas,
  },
  symbol: { ...interfaceType.controlCompact, color: light.text },
  figure: { ...interfaceType.figureCaption, color: light.textSecondary, flexShrink: 1 },
  positive: { color: light.positive },
  negative: { color: light.negative },
  credit: { alignSelf: 'flex-start', minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.caption, color: light.link },
});
