import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { countdownText } from '@/features/home/components/eventsMath';
import { OpenKey } from '@/features/home/components/OpenKey';
import type { MajorFinanceEvent } from '@/integrations/market-data/marketBriefing';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const ICON = dp(32);

/** Whether Home has a release to show: the next high-impact one still ahead. */
export function nextEvent(events: readonly MajorFinanceEvent[] | undefined, nowMs: number): MajorFinanceEvent | null {
  if (events === undefined) return null;
  let next: MajorFinanceEvent | null = null;
  for (const event of events) {
    if (event.scheduledAtMs >= nowMs && (next === null || event.scheduledAtMs < next.scheduledAtMs)) next = event;
  }
  return next;
}

/**
 * The next U.S. release on Home, as one flat white row beside Fear & Greed: the calendar's 3D mark, the
 * release's name under `Up next` and its countdown on a violet key, and a round open key at the end. Tapping it opens the news
 * screen straight on the events timeline. The countdown ticks once a minute; with no release ahead, Home
 * leaves the row out (`nextEvent`).
 */
export function EventsRow({ events }: { readonly events: readonly MajorFinanceEvent[] }) {
  const router = useRouter();
  const now = useMinute();
  const event = useMemo(() => nextEvent(events, now), [events, now]);
  if (event === null) return null;
  const countdown = countdownText(event.scheduledAtMs, now);
  return (
    <PressableScale
      accessibilityHint="Opens the events timeline"
      accessibilityLabel={`Up next, ${event.event}, ${countdown}`}
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/news', params: { tab: 'events' } })}
      pressedScale={0.985}
      style={styles.row}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name="calendar" size={ICON} />
      </View>
      {/* `Up next` with its countdown on one line, the release under it, so the name has the row's width. */}
      <View style={styles.copy}>
        <View style={styles.labelRow}>
          <Text style={styles.label}>Up next</Text>
          <View style={styles.countdown}>
            <Ionicons color={light.filterKey.violet.ink} name="time-outline" size={dp(12)} />
            <Text style={styles.countdownText}>{countdown}</Text>
          </View>
        </View>
        {/* Fits its line first; only a release name longer than a fifth past the row ends in an ellipsis. */}
        <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.title}>{event.event}</FitText>
      </View>
      <OpenKey />
    </PressableScale>
  );
}

function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return Math.floor(now / 60_000) * 60_000;
}

const styles = StyleSheet.create({
  // Flat, as the Fear & Greed row: one white face on the grey page, the 24 corner.
  row: {
    minHeight: dp(72),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  copy: { flex: 1, minWidth: 0, gap: dp(4) },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // `Up next` in the brand violet's ink (6.6:1 on white); the release in Poppins SemiBold 16 (16.9:1).
  label: { ...typography.timelineBadge, color: light.link },
  title: { ...typography.optionTitle, color: colors.textPrimary },
  // The countdown on a violet key, ink 6.4:1 on its fill.
  countdown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: dp(2),
    borderRadius: radii.pill,
    backgroundColor: light.filterKey.violet.fill,
  },
  countdownText: { ...typography.tileChip, color: light.filterKey.violet.ink },
});
