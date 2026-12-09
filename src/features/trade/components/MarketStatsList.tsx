import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { FitText } from '@/components/ui/FitText';
import { formatCompactUsd } from '@/domain/money/amount';
import {
  formatPhoenixRatePercent,
  isPhoenixPriceCurrent,
  type PhoenixFundingSchedule,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import { colors, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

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
  // Label left, figure right, one fixed-height row each with a hairline between, in a subtle card. The
  // rows are always there: a stale feed shows a dash in the same place, never a status line above them.
  return (
    <View style={marketCardStyle}>
      {rows.map((row, index) => (
        <View
          accessibilityLabel={`${row.label}, ${row.value ?? 'unavailable'}`}
          accessible
          key={row.label}
          style={[styles.row, index > 0 && styles.divided]}
        >
          <FitText containerStyle={styles.labelBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.label}>
            {row.label}
          </FitText>
          <FitText
            containerStyle={styles.valueBox}
            maxFontSizeMultiplier={textCap(1.15)}
            minScale={0.8}
            selectable
            style={[styles.value, row.value === null && styles.pending]}
          >
            {row.value ?? '—'}
          </FitText>
        </View>
      ))}
    </View>
  );
});

/**
 * The market screen's subtle card: one step lighter than the page with a hairline edge and the inner
 * 24 corner, so live figures are grouped without a heavy panel. Shared with the depth card.
 */
export const marketCardStyle = {
  paddingHorizontal: spacing.md,
  paddingVertical: spacing.xxs,
  borderRadius: radii.lg,
  borderCurve: 'continuous',
  borderWidth: StyleSheet.hairlineWidth,
  borderColor: colors.border,
  backgroundColor: colors.surface,
} as const;

function fundingTime(now: number, schedule: PhoenixFundingSchedule | undefined): string | null {
  if (schedule === undefined || schedule.startedAtMs > now + 5_000) return null;
  const elapsed = Math.max(0, now - schedule.startedAtMs);
  const nextInterval = schedule.startedAtMs + (Math.floor(elapsed / schedule.intervalMs) + 1) * schedule.intervalMs;
  const seconds = Math.ceil((nextInterval - now) / 1_000);
  const parts = [Math.floor(seconds / 3_600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map((value) => String(value).padStart(2, '0')).join(':');
}

const ROW_HEIGHT = dp(48);

const styles = StyleSheet.create({
  row: { minHeight: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  // 5.9:1 on the card.
  // The label takes the free width; both boxes shrink in proportion, so a long label or figure scales a
  // little instead of being cut.
  labelBox: { flexGrow: 1, flexShrink: 1, alignSelf: 'center' },
  valueBox: { flexShrink: 1, alignSelf: 'center' },
  // 5.9:1 on the card.
  label: { ...typography.bodyCompact, color: colors.textSecondary },
  // 16.8:1 on the card; tabular, so a ticking countdown or a live figure holds its width.
  value: { ...typography.rowLabel, color: colors.textPrimary, textAlign: 'right', fontVariant: ['tabular-nums'] },
  pending: { color: colors.textMuted },
});
