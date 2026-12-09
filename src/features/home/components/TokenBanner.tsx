import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Skeleton } from '@/components/feedback/Skeleton';
import { PressableScale } from '@/components/ui/PressableScale';
import { GOAL_HISTORY_DAY_MS, type GoalHistory } from '@/integrations/market-data/goalHistoryProtocol';
import { colors, layout, light, motion, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const HEIGHT = dp(168);
const BACK = layout.minTouchTarget;
/** The line keeps clear of the back key above it and the avatar that overlaps the banner's foot. */
const PLOT_TOP = dp(64);
const PLOT_BOTTOM = dp(24);
const STROKE = 2.5;
const FADE = FadeIn.duration(motion.valueFadeMs);
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * The token profile's banner, the way a profile carries its cover: the token's price history as one line
 * across a pale face in the move's own hue (green if it rose, red if it fell), the area under it in the
 * same hue, flat. The back key sits on it at the top left and the move over the available period at the top
 * right. Drawn once from the series at the banner's measured width; a placeholder holds its place first.
 */
export const TokenBanner = memo(function TokenBanner({ history, pending }: {
  readonly history: GoalHistory | null;
  readonly pending: boolean;
}) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };
  const move = history === null ? null : percentMove(history.start.priceUsd, history.end.priceUsd);
  const range = history === null ? null : chartRange(history.end.atMs - history.start.atMs);
  const up = move === null || move >= 0;
  const tone = move === null ? light.filterTone.violet : up ? light.filterTone.green : light.filterTone.red;
  const paths = useMemo(() => history === null || width === 0 ? null : chartPaths(history, width), [history, width]);
  return (
    <View onLayout={onLayout} style={[styles.banner, { backgroundColor: tone.fill }]}>
      {pending && history === null ? <Skeleton height={HEIGHT} radius={radii.panel} style={StyleSheet.absoluteFill} /> : null}
      {paths === null ? null : (
        <Animated.View {...(reduceMotion ? {} : { entering: FADE })} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
          <Svg height={HEIGHT} width={width}>
            <Path d={paths.area} fill={up ? light.chart.up : light.chart.down} fillOpacity={light.chart.fillOpacity} />
            <Path d={paths.line} fill="none" stroke={up ? light.chart.up : light.chart.down} strokeLinecap="round" strokeLinejoin="round" strokeWidth={STROKE} />
          </Svg>
        </Animated.View>
      )}
      <View style={styles.top}>
        <PressableScale
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/home');
          }}
          pressedScale={0.92}
          style={styles.back}
        >
          <Ionicons color={colors.textPrimary} name="chevron-back" size={dp(22)} />
        </PressableScale>
        {move === null || range === null ? null : (
          <View accessibilityLabel={`${up ? 'Up' : 'Down'} ${Math.abs(move).toFixed(2)}% over ${range.label}`} accessible style={styles.move}>
            <Text style={[styles.moveText, { color: up ? light.filterTone.green.ink : colors.negative }]}>
              {`${up ? '▲' : '▼'} ${Math.abs(move).toFixed(2)}%`}
            </Text>
            <Text style={styles.moveWindow}>{range.badge}</Text>
          </View>
        )}
      </View>
    </View>
  );
});

function chartRange(spanMs: number): { badge: string; label: string } {
  const unit = spanMs >= 2 * GOAL_HISTORY_DAY_MS ? 'day' : spanMs >= HOUR_MS ? 'hour' : 'minute';
  const divisor = unit === 'day' ? GOAL_HISTORY_DAY_MS : unit === 'hour' ? HOUR_MS : MINUTE_MS;
  const count = Math.max(1, Math.round(spanMs / divisor));
  return { badge: `${count}${unit[0]}`, label: `${count} ${unit}${count === 1 ? '' : 's'}` };
}

function percentMove(start: string, end: string): number | null {
  const from = Number(start);
  const to = Number(end);
  return from > 0 && Number.isFinite(to) ? ((to - from) / from) * 100 : null;
}

/** The line and its area, scaled into the plot band. Display only: the figures never come from here. */
function chartPaths(history: GoalHistory, width: number): { readonly line: string; readonly area: string } | null {
  const series = history.series.map(({ atMs, priceUsd }) => ({ atMs, price: Number(priceUsd) }))
    .filter(({ price }) => Number.isFinite(price) && price > 0);
  const first = series[0];
  const last = series.at(-1);
  if (first === undefined || last === undefined || last.atMs <= first.atMs) return null;
  const values = series.map(({ price }) => price);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || high || 1;
  const band = HEIGHT - PLOT_TOP - PLOT_BOTTOM;
  const scaleX = width / (last.atMs - first.atMs);
  const points = series.map(({ atMs, price }) =>
    `${((atMs - first.atMs) * scaleX).toFixed(1)},${(PLOT_TOP + band - ((price - low) / span) * band).toFixed(1)}`);
  const line = `M${points.join('L')}`;
  return { line, area: `${line}L${width},${HEIGHT}L0,${HEIGHT}Z` };
}

const styles = StyleSheet.create({
  // The cover: the page's 32 corner, clipped so the chart stays inside it.
  banner: { height: HEIGHT, overflow: 'hidden', borderRadius: radii.panel, borderCurve: 'continuous' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.sm },
  // A white disc, a full touch target, the chevron in the primary ink (16.9:1).
  back: { width: BACK, height: BACK, alignItems: 'center', justifyContent: 'center', borderRadius: BACK / 2, backgroundColor: light.sheet },
  // The move on a white pill: green 5.7:1 or red 5.8:1 on white, with its history window in grey.
  move: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + dp(2),
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  moveText: typography.tileChip,
  moveWindow: { ...typography.tileCaption, color: colors.textSecondary },
});
