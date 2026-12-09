import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import type { ChartInsets, ChartSeries } from '@/features/trade/components/chart/chartSeries';
import { candlePathsAt, linePathAt } from '@/features/trade/components/chart/chartZoom';
import { light, motion } from '@/theme/tokens';
import { useIsFocused } from 'expo-router';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const LINE_WIDTH = 3;
/** The plot is clipped at its right edge; this much past it keeps the line's round cap whole. */
const CAP_ROOM = LINE_WIDTH;
export const LIVE_DOT = 10;
const { chart } = motion;

/** The zoom and pan the reader has set (see `chartZoom`). */
export type ChartView = { readonly zoom: SharedValue<number>; readonly shift: SharedValue<number> };

/**
 * One range's drawing: faint rules at the price levels (static), then either the line with its area
 * in the line's hue fading to zero, or the candles (a wick and a body each, in the up or down hue,
 * batched into four paths). The paths are built on the UI thread from the series' base geometry for
 * the current zoom and pan, so pinching redraws them every frame without a React render. The plot is
 * clipped at the price labels, so a zoomed drawing never runs under them.
 */
export const ChartLayer = memo(function ChartLayer({
  id,
  insets,
  series,
  view,
}: {
  readonly id: string;
  readonly insets: ChartInsets;
  readonly series: ChartSeries;
  readonly view: ChartView;
}) {
  const color = series.up ? light.chart.up : light.chart.down;
  const fill = `chart-fill-${id}`;
  const clipWidth = series.plotRight + CAP_ROOM;
  return (
    <>
      <Svg height={series.height} style={StyleSheet.absoluteFill} width={series.width}>
        {series.levels.map((level) => (
          <Line
            key={level.label}
            stroke={light.chart.grid}
            strokeWidth={StyleSheet.hairlineWidth * 2}
            x1={insets.left}
            x2={series.plotRight}
            y1={level.y}
            y2={level.y}
          />
        ))}
      </Svg>
      <View style={[styles.plot, { width: clipWidth, height: series.height }]}>
        <Svg height={series.height} width={clipWidth}>
          <Defs>
            <LinearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={light.chart.fillOpacity} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {series.mode === 'candle'
            ? <CandleDrawing series={series} view={view} />
            : <LineDrawing color={color} fill={fill} series={series} view={view} />}
        </Svg>
      </View>
    </>
  );
});

function LineDrawing({ color, fill, series, view }: {
  readonly color: string;
  readonly fill: string;
  readonly series: ChartSeries;
  readonly view: ChartView;
}) {
  const { c1ys, c2ys, floor, plotLeft, plotRight, xs, ys } = series;
  const { shift, zoom } = view;
  const path = useDerivedValue(() => linePathAt(xs, ys, c1ys, c2ys, {
    left: plotLeft, right: plotRight, zoom: zoom.get(), shift: shift.get(),
  }));
  const lineProps = useAnimatedProps(() => ({ d: path.get().line }));
  const areaProps = useAnimatedProps(() => {
    const { firstX, lastX, line } = path.get();
    return { d: line === '' ? '' : `${line}L${lastX.toFixed(1)},${floor}L${firstX.toFixed(1)},${floor}Z` };
  });
  return (
    <>
      <AnimatedPath animatedProps={areaProps} fill={`url(#${fill})`} />
      <AnimatedPath animatedProps={lineProps} fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={LINE_WIDTH} />
    </>
  );
}

function CandleDrawing({ series, view }: { readonly series: ChartSeries; readonly view: ChartView }) {
  const { candles, plotLeft, plotRight } = series;
  const { shift, zoom } = view;
  const paths = useDerivedValue(() => candlePathsAt(candles, {
    left: plotLeft, right: plotRight, zoom: zoom.get(), shift: shift.get(),
  }));
  const upWicks = useAnimatedProps(() => ({ d: paths.get().upWicks }));
  const downWicks = useAnimatedProps(() => ({ d: paths.get().downWicks }));
  const upBodies = useAnimatedProps(() => ({ d: paths.get().upBodies }));
  const downBodies = useAnimatedProps(() => ({ d: paths.get().downBodies }));
  return (
    <>
      <AnimatedPath animatedProps={upWicks} stroke={light.chart.up} strokeLinecap="round" strokeWidth={1.5} />
      <AnimatedPath animatedProps={downWicks} stroke={light.chart.down} strokeLinecap="round" strokeWidth={1.5} />
      <AnimatedPath animatedProps={upBodies} fill={light.chart.up} />
      <AnimatedPath animatedProps={downBodies} fill={light.chart.down} />
    </>
  );
}

/**
 * The live end of the line: a solid dot on a white ring, with a halo that breathes. The breath runs only
 * while the screen is in front: a covered screen stays mounted, and a loop left running there kept the
 * UI thread committing a frame every 16 ms behind whatever was on top.
 */
export function LiveDot({ color, reduceMotion }: { readonly color: string; readonly reduceMotion: boolean }) {
  const breath = useSharedValue(0);
  const focused = useIsFocused();
  useEffect(() => {
    if (reduceMotion || !focused) return undefined;
    breath.set(withRepeat(withTiming(1, { duration: chart.pulseMs, easing: Easing.out(Easing.quad) }), -1, false));
    return () => {
      cancelAnimation(breath);
      breath.set(0);
    };
  }, [breath, focused, reduceMotion]);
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
  plot: { position: 'absolute', top: 0, left: 0, overflow: 'hidden' },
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
