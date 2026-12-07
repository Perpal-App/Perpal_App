import { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { PillFilters, type PillOption } from '@/components/ui/PillFilters';
import { readAppConfig } from '@/config/appConfig';
import { EventsPanel } from '@/features/home/components/EventsPanel';
import { NewsArticleCard, NewsDataCredit } from '@/features/home/components/NewsArticleCard';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { hasCoinGeckoNewsData, type NewsCategory } from '@/integrations/market-data/marketBriefing';
import { interfaceType, layout, light, spacing } from '@/theme/tokens';

type Filter = 'all' | NewsCategory | 'events';
const FILTERS: readonly PillOption<Filter>[] = [
  { id: 'all', label: 'All' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'perps', label: 'Perps' },
  { id: 'us-crypto', label: 'US crypto' },
  { id: 'fed', label: 'Fed' },
  { id: 'markets', label: 'Markets' },
  { id: 'events', label: 'Events' },
];

/**
 * All market news: the round back key and the title, the filter pills (only for categories the feed has),
 * then the stories as flat white cards 8 apart, and the data credit at the foot when CoinGecko data is
 * shown. `Events` swaps the stories for the events timeline and its Bitcoin chart (`EventsPanel`).
 */
export function MarketNewsScreen() {
  const config = readAppConfig();
  const gutter = useContentGutter();
  const { data, status } = useMarketBriefing(config.ok ? config.value.api.marketBriefingUrl : '');
  const [filter, setFilter] = useState<Filter>('all');
  const options = useMemo(() => {
    const categories = new Set(data?.news.map((article) => article.category));
    return FILTERS.filter(({ id }) => id === 'all' || (id === 'events' ? data !== null : categories.has(id)));
  }, [data]);
  const active = options.some(({ id }) => id === filter) ? filter : 'all';
  const articles = useMemo(() => {
    if (data === null || active === 'events') return [];
    return active === 'all' ? data.news : data.news.filter((article) => article.category === active);
  }, [active, data]);

  return (
    <AppScreen scroll={false}>
      <FlatList
        style={styles.list}
        contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}
        data={articles}
        keyExtractor={(article) => article.url}
        renderItem={({ item }) => <NewsArticleCard article={item} />}
        ItemSeparatorComponent={NewsSeparator}
        ListHeaderComponent={(
          <View style={styles.header}>
            <NewsScreenHeader fallback="/home" title="Market news" />
            {options.length > 1 ? <PillFilters inset={0} onSelect={setFilter} options={options} selected={active} /> : null}
          </View>
        )}
        ListFooterComponent={active !== 'events' && articles.some(hasCoinGeckoNewsData) ? <NewsDataCredit /> : null}
        ListEmptyComponent={active === 'events' ? <EventsPanel data={data} /> : status === 'error' || !config.ok
          ? <Text style={styles.note}>News is temporarily unavailable.</Text>
          : <SkeletonText role="label" width="85%" />}
      />
    </AppScreen>
  );
}

function NewsSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center', paddingBottom: spacing.xl },
  // 16 between the header and the pills, 16 under the pills before the first story.
  header: { gap: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.md },
  separator: { height: spacing.xs },
  note: { ...interfaceType.body, color: light.textSecondary },
});
