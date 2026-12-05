import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatSignedBpsPercent } from '@/domain/money/amount';
import { fetchNewsCoinHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory, NewsHistoryCoin } from '@/integrations/market-data/goalHistoryProtocol';
import { interfaceType, light, radii, spacing } from '@/theme/tokens';

const NAMES: Record<NewsHistoryCoin, string> = { bitcoin: 'Bitcoin', ethereum: 'Ethereum', solana: 'Solana' };
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function NewsCoinContext({ coin, origin }: {
  readonly coin: NewsHistoryCoin;
  readonly origin: string;
}) {
  const [history, setHistory] = useState<GoalHistory | 'loading' | 'unavailable'>('loading');
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void fetchNewsCoinHistory(origin, controller.signal, coin).then(
      (result) => { if (!controller.signal.aborted) setHistory(result); },
      () => { if (!controller.signal.aborted) setHistory('unavailable'); },
    );
    return () => controller.abort();
  }, [coin, origin]));

  const start = typeof history === 'string' ? null : BigInt(history.start.priceUsd.replace('.', ''));
  const end = typeof history === 'string' ? null : BigInt(history.end.priceUsd.replace('.', ''));
  const move = start === null || end === null ? null : formatSignedBpsPercent(Number((end - start) * 10_000n / start));

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>{NAMES[coin]} · 30-day price change</Text>
      {typeof history === 'string' ? (
        <Text accessibilityLiveRegion="polite" style={styles.caption}>
          {history === 'loading' ? 'Loading price history…' : 'Price history is unavailable.'}
        </Text>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.figure}>{move}</Text>
          <Text style={styles.caption}>{DATE_FORMAT.format(history.start.atMs)} – {DATE_FORMAT.format(history.end.atMs)} UTC</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: light.sheet, borderRadius: radii.panel, padding: spacing.md, gap: spacing.xs },
  title: { ...interfaceType.headline, color: light.text },
  figure: { ...interfaceType.figure, color: light.text },
  caption: { ...interfaceType.caption, color: light.textSecondary },
});
