import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { CoinGeckoCredit } from '@/components/ui/CoinGeckoCredit';
import { readAppConfig } from '@/config/appConfig';
import { EventsChart } from '@/features/home/components/EventsChart';
import { EventsTimeline } from '@/features/home/components/EventsTimeline';
import { marketEventKey, splitEvents } from '@/features/home/components/eventsMath';
import type { MarketBriefingState } from '@/features/home/hooks/useMarketBriefing';
import { fetchNewsCoinHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistoryPoint } from '@/integrations/market-data/goalHistoryProtocol';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/**
 * The news screen's `Events` tab: Bitcoin's last 30 days from CoinGecko with the past releases pinned on it,
 * then the timeline (coming up, and the past 30 days with what the market did across each).
 *
 * Quiet in every state: until the price history arrives the timeline shows on its own, and if it never
 * does the chart is simply left out and the past releases are listed without their market move. No error
 * is drawn.
 */
export function EventsPanel({ data, focusedEvent }: Pick<MarketBriefingState, 'data'> & { readonly focusedEvent?: string }) {
  const series = useBitcoinSeries();
  // Split once per new data, at the moment it arrived: the minute timer inside the timeline keeps the
  // countdowns current without redoing this.
  const split = useMemo(
    () => (data === null ? null : splitEvents(data.events, series ?? [], Date.now())),
    [data, series],
  );
  const chartEvents = useMemo(() => {
    if (split === null || series === null || series.length < 2) return [];
    const first = series[0]!.atMs;
    const last = series[series.length - 1]!.atMs;
    return split.past.filter((event) => event.scheduledAtMs >= first && event.scheduledAtMs <= last);
  }, [series, split]);
  if (split === null) {
    return (
      <View style={styles.root}>
        {[0, 1, 2].map((at) => <SkeletonText key={at} role="label" width="75%" />)}
      </View>
    );
  }
  const charted = series !== null && series.length >= 2;
  const matchesFocus = (event: Parameters<typeof marketEventKey>[0]) => marketEventKey(event) === focusedEvent;
  const ahead = focusedEvent ? split.ahead.filter(matchesFocus) : split.ahead;
  const past = focusedEvent ? split.past.filter(matchesFocus) : split.past;
  const pins = focusedEvent ? chartEvents.filter(matchesFocus) : chartEvents;
  return (
    <View style={styles.root}>
      {charted ? (
        <View style={styles.chartCard}>
          <EventsChart events={pins} series={series} />
          {/* The chart's price is CoinGecko's: credited at the card's foot, centred under its legend. */}
          <CoinGeckoCredit />
        </View>
      ) : null}
      {ahead.length === 0 && past.length === 0 ? (
        <Text style={styles.note}>{focusedEvent ? 'This release is no longer in the calendar.' : 'No high-impact U.S. releases this month.'}</Text>
      ) : (
        <EventsTimeline ahead={ahead} markNext={!focusedEvent || ahead[0] === split.ahead[0]} past={past} />
      )}
    </View>
  );
}

/** Bitcoin's 30-day series from the gateway (CoinGecko), or `null` until it arrives or if it cannot. */
function useBitcoinSeries(): readonly GoalHistoryPoint[] | null {
  const [series, setSeries] = useState<readonly GoalHistoryPoint[] | null>(null);
  useEffect(() => {
    const config = readAppConfig();
    if (!config.ok) return undefined;
    const abort = new AbortController();
    void fetchNewsCoinHistory(config.value.api.origin, abort.signal, 'bitcoin')
      .then((history) => { if (!abort.signal.aborted) setSeries(history.series); })
      .catch(() => undefined);
    return () => abort.abort();
  }, []);
  return series;
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  // The chart on a flat white card, the 32 corner, 16 inside.
  chartCard: {
    padding: spacing.md,
    borderRadius: radii.panel,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  note: { ...typography.bodyCompact, color: colors.textSecondary },
});
