import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import type { ChartInsets, ChartSeries } from '@/features/trade/components/chart/chartSeries';
import { light, motion } from '@/theme/tokens';

const LINE_WIDTH = 3;
export const LIVE_DOT = 10;
const { chart } = motion;

/**
 * One range's drawing, static: faint rules at the price levels, then either the line with its area
 * in the line's hue fading to zero, or the candles (a wick and a body each, in the up or down
 * hue, batched into four paths). Drawn once per update; the chart moves it as a whole, never its path data.
 */
export const ChartLayer = memo(function ChartLayer({
  id,
  insets,
  series,
}: {
  readonly id: string;
  readonly insets: ChartInsets;
  readonly series: ChartSeries;
}) {
  const color = series.up ? light.chart.up : light.chart.down;
  const fill = `chart-fill-${id}`;
  return (
    <Svg height={series.height} width={series.width}>
      <Defs>
        <LinearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity={light.chart.fillOpacity} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {series.levels.map((level) => (
        <Line
          key={level.label}
          stroke={light.chart.grid}
          strokeWidth={StyleSheet.hairlineWidth * 2}
          x1={insets.left}
          x2={series.width - insets.right}
          y1={level.y}
          y2={level.y}
        />
      ))}
      {series.mode === 'candle' ? (
        <>
          {series.candles.upWicks === '' ? null : <Path d={series.candles.upWicks} stroke={light.chart.up} strokeLinecap="round" strokeWidth={1.5} />}
          {series.candles.downWicks === '' ? null : <Path d={series.candles.downWicks} stroke={light.chart.down} strokeLinecap="round" strokeWidth={1.5} />}
          {series.candles.upBodies === '' ? null : <Path d={series.candles.upBodies} fill={light.chart.up} />}
          {series.candles.downBodies === '' ? null : <Path d={series.candles.downBodies} fill={light.chart.down} />}
        </>
      ) : (
        <>
          <Path d={series.areaPath} fill={`url(#${fill})`} />
          <Path d={series.linePath} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={LINE_WIDTH} />
        </>
      )}
    </Svg>
  );
});

/** The live end of the line: a solid dot on a white ring, with a halo that breathes. */
export function LiveDot({ color, reduceMotion }: { readonly color: string; readonly reduceMotion: boolean }) {
  const breath = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    breath.set(withRepeat(withTiming(1, { duration: chart.pulseMs, easing: Easing.out(Easing.quad) }), -1, false));
  }, [breath, reduceMotion]);
  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.35 * (1 - breath.get()),
    transform: [{ scale: 1 + (chart.pulseScale - 1) * breath.get() }],
  }));
  return (
    <View style={styles.liveDot}>
      <Animated.View style={[styles.halo, { backgroundColor: color }, haloStyle]} />
      <View style={[styles.liveCore, { backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  liveDot: { width: LIVE_DOT, height: LIVE_DOT, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: LIVE_DOT, height: LIVE_DOT, borderRadius: LIVE_DOT / 2 },
  liveCore: {
    width: LIVE_DOT,
    height: LIVE_DOT,
    borderRadius: LIVE_DOT / 2,
    borderWidth: 2,
    borderColor: light.chart.dotRing,
  },
});
