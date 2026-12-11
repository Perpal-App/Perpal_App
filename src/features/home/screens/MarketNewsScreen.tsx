import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type ListRenderItem } from 'react-native';
import Animated, {
  Easing, cancelAnimation, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming,
} from 'react-native-reanimated';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { PillFilters, type PillOption } from '@/components/ui/PillFilters';
import { readAppConfig } from '@/config/appConfig';
import { EventsPanel } from '@/features/home/components/EventsPanel';
import { NewsArticleCard } from '@/features/home/components/NewsArticleCard';
import { NewsScreenHeader } from '@/features/home/components/NewsScreenHeader';
import { useMarketBriefing } from '@/features/home/hooks/useMarketBriefing';
import { hasCoinGeckoNewsData, type MarketNewsArticle, type NewsCategory } from '@/integrations/market-data/marketBriefing';
import { interfaceType, layout, light, motion, spacing } from '@/theme/tokens';

type Filter = NewsCategory | 'events';
const FILTERS: readonly PillOption<Filter>[] = [
  { id: 'crypto', label: 'Crypto' },
  { id: 'perps', label: 'Perps' },
  { id: 'us-crypto', label: 'US crypto' },
  { id: 'fed', label: 'Fed' },
  { id: 'markets', label: 'Markets' },
  { id: 'events', label: 'Events' },
];
const FADE_IN = { duration: motion.news.inMs, easing: Easing.bezier(0.22, 1, 0.36, 1) } as const;
const FADE_OUT = { duration: motion.news.outMs, easing: Easing.bezier(0.4, 0, 1, 1) } as const;

/**
 * All market news: the round back key, the title and the filter pills held at the top, then the stories
 * as flat white cards 8 apart under them.
 * `Crypto` leads (there is no `All`: it held the same stories); `Events` swaps the stories for the events
 * timeline and its Bitcoin chart (`EventsPanel`). Pills show only for what the feed has.
 *
 * Switching a filter is an iOS crossfade: the pill crossfades on the UI thread, the list fades out over
 * `motion.news.outMs`, the new one is drawn and put back at its top while it is clear, then it fades,
 * rises `rise` points and settles from 99% scale over `inMs`. The cards are memoised and the
 * list keeps a stable renderer, so a switch draws only the cards it shows.
 */
export function MarketNewsScreen() {
  const config = readAppConfig();
  const gutter = useContentGutter();
  const reduceMotion = useReducedMotion();
  const { data, status } = useMarketBriefing(config.ok ? config.value.api.marketBriefingUrl : '');
  // Home's events row opens straight on the timeline (`/news?tab=events`).
  const router = useRouter();
  const { tab, article, event } = useLocalSearchParams<{ tab?: string; article?: string; event?: string }>();
  const [filter, setFilter] = useState<Filter>(FILTERS.find((option) => option.id === tab)?.id ?? 'crypto');
  const options = useMemo(() => {
    const categories = new Set(data?.news.map((article) => article.category));
    return FILTERS.filter(({ id }) => (id === 'events' ? data !== null : categories.has(id)));
  }, [data]);
  // The chosen filter while the feed has it, else the first it has.
  const active = options.some(({ id }) => id === filter) ? filter : (options[0]?.id ?? 'crypto');
  const articles = useMemo(() => {
    if (data === null || active === 'events') return [];
    const matches = data.news.filter((item) => item.category === active);
    const selected = matches.find((item) => item.url === article);
    return selected === undefined ? matches : [selected, ...matches.filter((item) => item !== selected)];
  }, [active, article, data]);

  const list = useRef<FlatList<MarketNewsArticle>>(null);
  const shown = useSharedValue(1);
  const mounted = useRef(false);
  // The old list fades out quickly on the UI thread, the new one is drawn while it is clear, then it fades
  // and rises in: one crossfade, exit quicker than entrance, and the swap never seen. A second tap during
  // the fade simply retargets it.
  const choose = useCallback((next: Filter) => {
    if (reduceMotion) {
      setFilter(next);
      return;
    }
    cancelAnimation(shown);
    shown.set(withTiming(0, FADE_OUT, (done) => {
      if (done === true) runOnJS(setFilter)(next);
    }));
  }, [reduceMotion, shown]);
  useLayoutEffect(() => {
    if (mounted.current) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [active]);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    shown.set(reduceMotion ? 1 : withTiming(1, FADE_IN));
  }, [active, reduceMotion, shown]);
  const listStyle = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateY: (1 - shown.get()) * motion.news.rise }, { scale: 0.99 + shown.get() * 0.01 }],
  }));
  const renderItem = useCallback<ListRenderItem<MarketNewsArticle>>(({ item }) => <NewsArticleCard article={item} />, []);

  return (
    <AppScreen scroll={false}>
      <View style={[styles.column, { paddingHorizontal: gutter }]}>
        <View style={styles.header}>
          <NewsScreenHeader fallback="/home" title="Market news" />
          {options.length > 1 ? <PillFilters inset={0} onSelect={(next) => {
            if (event || article) router.setParams({ event: '', article: '' });
            choose(next);
          }} options={options} selected={active} /> : null}
          {active === 'events' && event ? (
            <Pressable accessibilityRole="button" onPress={() => router.setParams({ event: '' })} style={styles.eventAction}>
              <Text style={styles.eventLink}>Show all events</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <Animated.View style={[styles.list, listStyle]}>
        <FlatList
          ref={list}
          contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}
          data={articles}
          initialNumToRender={8}
          ItemSeparatorComponent={NewsSeparator}
          keyExtractor={keyOf}
          ListEmptyComponent={active === 'events' ? <EventsPanel data={data} focusedEvent={event ?? ''} /> : status === 'error' || !config.ok
            ? <Text style={styles.note}>News is temporarily unavailable.</Text>
            : <SkeletonText role="label" width="85%" />}
          // At the list's foot, centred, after the last story, where a credit is read and never pushes news down.
          ListFooterComponent={articles.some(hasCoinGeckoNewsData) ? <CoinGeckoCredit /> : null}
          maxToRenderPerBatch={8}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          windowSize={7}
        />
      </Animated.View>
    </AppScreen>
  );
}

function keyOf(article: MarketNewsArticle): string {
  return article.url;
}

function NewsSeparator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  // The header and pills, held above the list: 16 between them, 12 under the pills.
  header: { gap: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.sm },
  list: { flex: 1 },
  content: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center', paddingTop: spacing.xxs, paddingBottom: spacing.xl },
  separator: { height: spacing.xs },
  note: { ...interfaceType.body, color: light.textSecondary },
  eventAction: { minHeight: layout.minTouchTarget, justifyContent: 'center', alignSelf: 'flex-start' },
  eventLink: { ...interfaceType.body, color: light.link },
});
