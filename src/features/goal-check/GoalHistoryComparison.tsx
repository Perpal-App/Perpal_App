import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { compareGoalWithHistory, formatGoalUsdc } from '@/domain/goals/goalPlan';
import { fetchGoalHistory } from '@/integrations/market-data/goalHistory';
import type { GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import { showAppToast } from '@/storage/appToast';
import { interfaceType, layout, light, spacing } from '@/theme/tokens';

const COINGECKO_ATTRIBUTION_URL = 'https://www.coingecko.com/en/api';

export function GoalHistoryComparison({ gatewayOrigin, targetBaseUnits }: {
  readonly gatewayOrigin: string;
  readonly targetBaseUnits: bigint;
}) {
  const [state, setState] = useState<GoalHistory | 'loading' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    void fetchGoalHistory(gatewayOrigin, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState(data);
      },
      () => {
        if (!controller.signal.aborted) setState('error');
      },
    );
    return () => controller.abort();
  }, [gatewayOrigin, attempt]));

  return (
    <View style={styles.section}>
      <Text style={styles.heading}>If your goal amount had tracked SOL</Text>
      {state === 'loading' ? (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>Loading SOL history…</Text>
      ) : state === 'error' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.detail}>SOL history is unavailable.</Text>
          <Pressable accessibilityRole="button" onPress={() => { setState('loading'); setAttempt((value) => value + 1); }} style={styles.control}>
            <Text style={styles.link}>Retry history</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text selectable style={styles.figure}>
            {formatGoalUsdc(targetBaseUnits)} → {formatGoalUsdc(compareGoalWithHistory(targetBaseUnits, state.start.priceUsd, state.end.priceUsd))}
          </Text>
          <Text style={styles.detail}>{historyDate(state.start.atMs)} – {historyDate(state.end.atMs)} (UTC)</Text>
          <Text style={styles.detail}>Past price change only. Assumes 1 USDC = $1, before fees.</Text>
        </>
      )}
      <Pressable
        accessibilityRole="link"
        onPress={() => { void Linking.openURL(COINGECKO_ATTRIBUTION_URL).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open CoinGecko.' })); }}
        style={styles.control}
      >
        <Text style={styles.link}>Data provided by CoinGecko</Text>
      </Pressable>
    </View>
  );
}

function historyDate(atMs: number): string {
  return new Date(atMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: light.separator, paddingTop: spacing.md },
  heading: { ...interfaceType.headline, color: light.text },
  figure: { ...interfaceType.figure, color: light.text },
  detail: { ...interfaceType.figureCaption, color: light.textSecondary },
  control: { minHeight: layout.minTouchTarget, alignSelf: 'flex-start', justifyContent: 'center' },
  link: { ...interfaceType.caption, color: light.link },
});
