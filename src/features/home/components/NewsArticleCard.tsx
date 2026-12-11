import { Image } from 'expo-image';
import { openBrowserAsync } from 'expo-web-browser';
import { memo, useState } from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { formatCompactTokenPrice, formatSignedBpsPercent, parseAmount } from '@/domain/money/amount';
import type { MarketNewsArticle } from '@/integrations/market-data/marketBriefing';
import { NEWS_PRICE_DECIMALS, NEWS_PRICE_MAX_AGE_MS, type NewsToken } from '@/integrations/market-data/newsTokenProtocol';
import { showAppToast } from '@/storage/appToast';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * One story in the news list, flat like the rest of the app: a white face with the 24 corner, no edge, lip
 * or shadow; the picture as a 72 square with the corner nested (16) at the left, the headline and its
 * source and time beside it, and the tokens it names in one row at the foot (`NewsTokenRow`). Tapping it
 * opens the full story in the in-app browser: the card already shows everything the feed has.
 */
export const NewsArticleCard = memo(function NewsArticleCard({ article }: { readonly article: MarketNewsArticle }) {
  const tokens = presentNewsTokens(article.relatedTokens);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={[article.headline, article.source, ...tokens.map(({ label }) => label)].join(', ')}
      accessibilityHint="Opens the full story"
      onPress={() => void openNewsLink(article.url)}
      pressedScale={0.98}
      style={styles.card}
    >
      <View style={styles.row}>
        <NewsArticleImage imageUrl={article.imageUrl} thumbnail />
        <View style={styles.copy}>
          <Text numberOfLines={3} style={styles.headline}>{article.headline}</Text>
          <Text numberOfLines={1} style={styles.meta}>{`${article.source} · ${formatArticleDate(article.publishedAtMs)}`}</Text>
        </View>
      </View>
      <NewsTokenRow tokens={tokens} />
    </PressableScale>
  );
});
export function NewsArticleImage({ imageUrl, loadImage = true, thumbnail = false, style }: {
  readonly imageUrl: string | null;
  readonly loadImage?: boolean;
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
      {loadImage ? (
        <Image
          cachePolicy={!thumbnail && Platform.OS === 'android' ? 'memory-disk' : 'disk'}
          contentFit="cover"
          onError={() => setFailedUrl(imageUrl)}
          recyclingKey={imageUrl}
          source={{ uri: imageUrl }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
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

/** Keys that fit one row on a phone; the rest are counted in a last key. */
const MAX_TOKEN_KEYS = 3;

/**
 * The tokens a story names, in one row that never wraps, 8 apart: each a flat grey key with its ticker and
 * its 24h move in green or red, signed so it never relies on colour. A single token shows its price too;
 * with more there is room only for the move, and past three a last key counts the rest.
 */
export function NewsTokenRow({ tokens }: { readonly tokens: ReturnType<typeof presentNewsTokens> }) {
  if (tokens.length === 0) return null;
  const shown = tokens.slice(0, MAX_TOKEN_KEYS);
  const more = tokens.length - shown.length;
  // The price only beside a single token: with two or more, the ticker and the move are what fit.
  const withPrice = tokens.length === 1;
  return (
    <View style={styles.tokens}>
      {shown.map((token) => (
        <View key={token.id} style={styles.token}>
          <Text style={styles.symbol}>{token.symbol}</Text>
          {withPrice && token.price !== null ? <Text style={styles.price}>{token.price}</Text> : null}
          {token.move === null ? null : (
            <Text style={[styles.move, token.change !== null && token.change < 0 ? styles.down : styles.up]}>{token.move}</Text>
          )}
        </View>
      ))}
      {more > 0 ? <View style={styles.token}><Text style={styles.price}>{`+${more}`}</Text></View> : null}
    </View>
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
  // Flat: one white face on the page, the 24 corner, 12 inside, 12 between the story and its tokens.
  card: {
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  copy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  // Poppins SemiBold 15, 16.9:1 on white; the source and time in the secondary ink, 7.9:1.
  headline: { ...typography.newsRowTitle, color: light.text },
  meta: { ...typography.newsMeta, color: light.textSecondary },
  image: { backgroundColor: light.canvas, overflow: 'hidden' },
  cover: { width: '100%', aspectRatio: 16 / 9 },
  // The picture as a square with the card's corner nested in it (24 less the 12 inset is 12; 16 reads
  // rounder at this size).
  thumbnail: { width: dp(72), aspectRatio: 1, borderRadius: radii.md, borderCurve: 'continuous' },
  tokens: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2), overflow: 'hidden' },
  // A flat grey key on the white card.
  // Compact: 8 in at the sides, 4 above and below, 4 between its parts.
  token: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: light.newsChip,
  },
  // The ticker in the primary ink (15.2:1 on the key), the price in the secondary (7.0:1), the move in
  // green or red (6.3:1, 6.8:1).
  symbol: { ...typography.newsToken, color: light.text },
  price: { ...typography.newsToken, color: light.textSecondary },
  move: typography.newsToken,
  up: { color: light.tileGain },
  down: { color: light.tileLoss },
});
