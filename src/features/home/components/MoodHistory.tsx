import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { bandTone, sentence } from '@/features/home/components/moodBands';
import type { FearGreedIndex, FearGreedPoint } from '@/integrations/market-data/fearGreed';
import { colors, light, neutral, radii, spacing, typography } from '@/theme/tokens';

const DAY_MS = 24 * 60 * 60 * 1_000;
/** How far a reading may sit from the day asked for and still count as that day's. */
const DAY_SLACK_MS = 18 * 60 * 60 * 1_000;
const PERIODS = [
  { label: 'Yesterday', days: 1 },
  { label: 'Last week', days: 7 },
  { label: 'Last month', days: 30 },
] as const;

/**
 * Fear & Greed a day, a week and a month back, one line each: when, the band's name in its colour, and the
 * reading on a round key in that colour. Today's is the gauge's, so it is not repeated. A period the
 * provider has no reading for is left out; days are matched by time, so a missing day never shifts the
 * others. Nothing at all without any of them.
 */
export function MoodHistory({ data }: { readonly data: FearGreedIndex }) {
  const rows = PERIODS.flatMap(({ label, days }) => {
    const point = readingOn(data.history, data.updatedAtMs - days * DAY_MS);
    return point === null ? [] : [{ label, point }];
  });
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      <Text accessibilityRole="header" style={styles.title}>History</Text>
      {rows.map(({ label, point }, index) => {
        const tone = bandTone(point.classification);
        return (
          <View
            accessibilityLabel={`${label}, ${point.value}, ${point.classification}`}
            accessible
            key={label}
            style={[styles.row, index > 0 && styles.rule]}
          >
            <Text style={styles.label}>{label}</Text>
            <Text style={[styles.band, { color: tone.deep }]}>{sentence(point.classification)}</Text>
            <View style={[styles.key, { backgroundColor: tone.deep }]}>
              <Text style={styles.figure}>{point.value}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/**
 * When the provider publishes next, counted down: `Next update in 10 h 17 min 25 s`, then `Updating soon`
 * once it is due (the screen's own refresh brings the new reading in). Nothing when the provider gave no
 * time. The countdown is text on a one-second timer, not an animation.
 */
export function MoodNextUpdate({ atMs }: { readonly atMs: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (atMs === null) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [atMs]);
  if (atMs === null) return null;
  const left = Math.max(0, Math.round((atMs - now) / 1_000));
  const text = left === 0 ? 'Updating soon' : `Next update in ${countdown(left)}`;
  return <Text accessibilityLiveRegion="none" style={styles.next}>{text}</Text>;
}

function readingOn(history: readonly FearGreedPoint[], targetMs: number): FearGreedPoint | null {
  let best: FearGreedPoint | null = null;
  for (const point of history) {
    const off = Math.abs(point.atMs - targetMs);
    if (off <= DAY_SLACK_MS && (best === null || off < Math.abs(best.atMs - targetMs))) best = point;
  }
  return best;
}

function countdown(seconds: number): string {
  const h = Math.floor(seconds / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  const s = seconds % 60;
  return [h > 0 ? `${h} h` : null, h > 0 || m > 0 ? `${m} min` : null, `${s} s`].filter(Boolean).join(' ');
}

const styles = StyleSheet.create({
  list: { alignSelf: 'stretch' },
  // Poppins SemiBold 15, 16.9:1 on the card; 4 above the first row.
  title: { ...typography.moodLabel, marginBottom: spacing.xxs, color: colors.textPrimary },
  // One line a row, 44 tall, hairlines between: when at the left, the band and its key at the right.
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: neutral[6] },
  // 14 in the primary ink, 16.9:1; the band in its deep colour (4.6:1 or more).
  label: { ...typography.bodyCompact, flex: 1, minWidth: 0, color: colors.textPrimary },
  band: typography.moodRowBand,
  // The reading on a round key in the band's deep colour, the figure white on it (4.6:1 or more).
  key: {
    minWidth: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
  },
  figure: { ...typography.moodFigure, color: light.textOnSolid },
  // 12 in the secondary ink, 7.6:1 on the card; tabular, so the seconds do not jitter.
  next: { ...typography.moodCaption, fontVariant: ['tabular-nums'], color: colors.textSecondary },
});
