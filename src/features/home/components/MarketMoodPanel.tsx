import { StyleSheet, Text, View } from 'react-native';

import { MoodChart } from '@/features/home/components/MoodChart';
import { MoodGauge } from '@/features/home/components/MoodGauge';
import { MoodHistory, MoodNextUpdate } from '@/features/home/components/MoodHistory';
import { useMarketMood } from '@/features/home/hooks/marketMoodStore';
import { colors, light, spacing, typography } from '@/theme/tokens';

/**
 * Fear & Greed in full, in the card that rises from the bottom like the swap card: the title and when it
 * was updated, the gauge with today's reading, the last 30 days as a line to touch and read, the values a
 * day, a week and a month back, and the countdown to the next update beside the source. Nothing is said
 * twice: today's reading is the gauge's alone.
 *
 * Only what the provider sent is drawn: no chart under two readings, no row for a day it has no reading
 * for, no countdown it did not give. Home only offers the card once a reading is in, so there is no
 * loading or error state here; should the reading be gone, the card is simply empty.
 */
export function MarketMoodPanel() {
  const { data } = useMarketMood();
  if (data === null) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Fear & Greed</Text>
        <Text style={styles.updated}>{updatedText(data.updatedAtMs)}</Text>
      </View>
      <MoodGauge classification={data.classification} value={data.value} />
      <MoodChart history={data.history} />
      <MoodHistory data={data} />
      <View style={styles.footer}>
        <MoodNextUpdate atMs={data.nextUpdateAtMs} />
        <Text style={styles.source}>{data.source}</Text>
      </View>
    </View>
  );
}

/**
 * `Updated today, 10:30`, `Updated yesterday, 09:00`, or `Updated Tue, 11 Apr`. A timestamp ahead of the
 * device's clock is read as now.
 */
export function updatedText(atMs: number): string {
  const at = new Date(Math.min(atMs, Date.now()));
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === today.toDateString()) return `Updated today, ${time}`;
  if (at.toDateString() === yesterday.toDateString()) return `Updated yesterday, ${time}`;
  return `Updated ${at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`;
}

const styles = StyleSheet.create({
  // The card's own padding holds it; 16 between the parts, nothing wider.
  panel: { gap: spacing.md },
  header: { gap: 2 },
  // Poppins Bold 20, the card titles' style, 16.9:1 on the card.
  title: { ...typography.navTitle, color: colors.textPrimary },
  // 12 in the secondary ink, 7.6:1 on the card.
  updated: { ...typography.moodCaption, color: colors.textSecondary },
  // The countdown at the left and the source at the right, on a hairline.
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: light.chartGrid,
  },
  // 12 muted, 5.8:1 on the card.
  source: { ...typography.moodCaption, color: colors.textMuted },
});
