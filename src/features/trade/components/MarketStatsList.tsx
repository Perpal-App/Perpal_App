import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { formatCompactUsd } from '@/domain/money/amount';
import {
  formatPhoenixRatePercent,
  isPhoenixPriceCurrent,
  type PhoenixFundingSchedule,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, spacing, typography } from '@/theme/tokens';

export const MarketStatsList = memo(function MarketStatsList({
  fundingSchedule,
  snapshot,
}: {
  readonly fundingSchedule: PhoenixFundingSchedule | undefined;
  readonly snapshot: PhoenixMarketSnapshot | null;
}) {
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const refreshClock = () => {
      clearInterval(timer);
      if (AppState.currentState === 'background') return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 1_000);
    };
    refreshClock();
    const appState = AppState.addEventListener('change', refreshClock);
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, []));

  const stats = snapshot !== null && isPhoenixPriceCurrent(snapshot, now) ? snapshot : null;
  const rows = [
    { label: 'Open interest', value: stats === null ? null : formatCompactUsd(stats.openInterest) },
    { label: '24h volume', value: stats === null ? null : formatCompactUsd(stats.volume24h) },
    { label: 'Funding rate', value: stats === null ? null : formatPhoenixRatePercent(stats.fundingRate) },
    { label: 'Funding countdown', value: stats === null ? null : fundingTime(now, fundingSchedule) },
  ];
  return (
    <View style={styles.list}>
      {stats === null ? <Text style={styles.label}>Updating Phoenix market stats…</Text> : null}
      {rows.map((row) => (
        <View accessibilityLabel={`${row.label}, ${row.value ?? 'unavailable'}`} accessible key={row.label} style={styles.row}>
          <Text style={styles.label}>{row.label}</Text>
          <Text selectable style={styles.value}>{row.value ?? '—'}</Text>
        </View>
      ))}
    </View>
  );
});

function fundingTime(now: number, schedule: PhoenixFundingSchedule | undefined): string | null {
  if (schedule === undefined || schedule.startedAtMs > now + 5_000) return null;
  const elapsed = Math.max(0, now - schedule.startedAtMs);
  const nextInterval = schedule.startedAtMs + (Math.floor(elapsed / schedule.intervalMs) + 1) * schedule.intervalMs;
  const seconds = Math.ceil((nextInterval - now) / 1_000);
  const parts = [Math.floor(seconds / 3_600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map((value) => String(value).padStart(2, '0')).join(':');
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md },
  // 6.78:1 on the page.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  // 14.62:1 on the page; tabular so live figures hold their width.
  value: { ...typography.rowLabel, flexShrink: 1, color: colors.textPrimary, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
