import { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';
import { ChartLayer, LIVE_DOT, LiveDot, type ChartView } from '@/features/trade/components/chart/ChartLayer';
import type { LineFeed } from './useLineScroll';
import { viewX } from '@/features/trade/components/chart/chartZoom';
import type { ChartInsets, ChartSeries } from '@/features/trade/components/chart/chartSeries';
import { FitText } from '@/components/ui/FitText';
import { textCap } from '@/theme/density';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

const { chart } = motion;
const REVEAL = { duration: chart.revealMs, easing: Easing.out(Easing.cubic) } as const;
const FADE_IN = { duration: chart.fadeInMs, easing: Easing.out(Easing.quad) } as const;
const FADE_OUT = { duration: chart.fadeOutMs, easing: Easing.in(Easing.quad) } as const;
export const PILL_HEIGHT = 22;

/**
 * One range's drawing and its axis labels, with its own animation state.
 *
 * Mounted per series key, so every value starts hidden on the layer's first frame. Shared values held
 * by the parent were still at "shown" from the last transition when a new layer mounted, so it drew
 * fully for a frame before the reset reached the UI thread and the reveal began: that flash was the
 * jitter. The drawing is uncovered left to right by a clip that travels while the drawing inside it
 * counter-travels (transforms only), starting one frame late so its first draw is done before it
 * moves, and cached as a texture while it moves. When `leaving`, the whole layer fades out, quicker,
 * and reports when it has gone.
 */
export const RevealLayer = memo(function RevealLayer({
  dim,
  feed,
  insets,
  leaving,
  onLeft,
  onRevealed,
  reduceMotion,
  series,
  view,
}: {
  readonly dim: SharedValue<number>;
  readonly feed?: LineFeed | undefined;
  readonly insets: ChartInsets;
  readonly leaving: boolean;
  readonly onLeft: (key: string) => void;
  readonly onRevealed: (key: string) => void;
  readonly reduceMotion: boolean;
  readonly series: ChartSeries;
  readonly view: ChartView;
}) {
  // Cached as a texture only while the reveal moves it. Once it has landed the paths redraw with the
  // zoom every frame, and a cached texture would have to be rebuilt on each of them.
  const [revealing, setRevealing] = useState(!reduceMotion);
  const reveal = useSharedValue(reduceMotion ? 1 : 0);
  const shown = useSharedValue(reduceMotion ? 1 : 0);
  const out = useSharedValue(1);
  useEffect(() => {
    const key = series.key;
    if (reduceMotion) {
      onRevealed(key);
      return;
    }
    const landed = () => {
      setRevealing(false);
      onRevealed(key);
    };
    reveal.set(withDelay(chart.revealDelayMs, withTiming(1, REVEAL, (done) => {
      if (done === true) runOnJS(landed)();
    })));
    shown.set(withDelay(chart.revealDelayMs, withTiming(1, FADE_IN)));
    // Mount only: the layer reveals once, when it first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!leaving) return;
    const key = series.key;
    if (reduceMotion) {
      out.set(0);
      onLeft(key);
      return;
    }
    out.set(withTiming(0, FADE_OUT, (done) => {
      if (done === true) runOnJS(onLeft)(key);
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);

  const width = series.width;
  const layerStyle = useAnimatedStyle(() => ({ opacity: out.get() * dim.get() }));
  const clipStyle = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateX: -(1 - reveal.get()) * width }],
  }));
  const drawingStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - reveal.get()) * width }] }));
  const axesStyle = useAnimatedStyle(() => ({ opacity: shown.get() }));

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, layerStyle]}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.clip, clipStyle]}>
        <Animated.View renderToHardwareTextureAndroid={revealing} shouldRasterizeIOS={revealing} style={[StyleSheet.absoluteFill, drawingStyle]}>
          <ChartLayer feed={feed} id={series.key} insets={insets} series={series} view={view} />
        </Animated.View>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, axesStyle]}>
        {series.levels.map((level) => (
          <Level key={level.label} label={level.label} liveY={feed?.liveY} width={insets.right - spacing.xs} y={level.y} />
        ))}
      </Animated.View>
    </Animated.View>
  );
});

/**
 * One price label down the right edge. On a live seconds line (`liveY` given) it fades out while the live
 * pill passes over it and back in once the pill has moved on, on the UI thread (opacity only), so the pill
 * never sits on top of a half-covered label. Elsewhere it is static.
 */
function Level({ label, liveY, width, y }: {
  readonly label: string;
  readonly liveY: SharedValue<number> | undefined;
  readonly width: number;
  readonly y: number;
}) {
  const clear = useAnimatedStyle(() => {
    if (liveY === undefined) return { opacity: 1 };
    const gap = Math.abs(liveY.get() - y);
    // Gone once the pill (22 tall) and the label (16) would touch, centre to centre; whole again 8 past that.
    return { opacity: Math.min(1, Math.max(0, (gap - PILL_HEIGHT * 0.85) / (PILL_HEIGHT * 0.35))) };
  });
  return (
    <Animated.View style={[styles.levelBox, { width, top: y - 8 }, clear]}>
      <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.level}>{label}</FitText>
    </Animated.View>
  );
}

/**
 * The live end of the current range: the dashed price line, its pill, and the breathing dot.
 * Mounted per series key, hidden on its first frame, it fades in as the reveal reaches the right
 * edge; after that it glides with `liveX`/`liveY` as the price moves, and steps back while scrubbing.
 */
export function LiveEnd({
  dim,
  showDot = true,
  insets,
  instant = false,
  liveX,
  liveY,
  reduceMotion,
  scrubbing,
  series,
  view,
}: {
  readonly dim: SharedValue<number>;
  readonly insets: ChartInsets;
  readonly liveX: SharedValue<number>;
  readonly instant?: boolean;
  readonly showDot?: boolean;
  readonly liveY: SharedValue<number>;
  readonly reduceMotion: boolean;
  readonly scrubbing: SharedValue<number>;
  readonly series: ChartSeries;
  readonly view: ChartView;
}) {
  const { plotLeft, plotRight } = series;
  const shown = useSharedValue(reduceMotion || instant ? 1 : 0);
  useEffect(() => {
    if (reduceMotion || instant) return;
    shown.set(withDelay(chart.revealDelayMs + chart.revealMs * 0.7, withTiming(1, FADE_IN)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lineStyle = useAnimatedStyle(() => ({
    opacity: shown.get() * dim.get(),
    transform: [{ translateY: liveY.get() - PILL_HEIGHT / 2 }],
  }));
  // The dot follows the zoom: zoomed in on the past, the live end is off past the right edge, and the
  // dot waits there (hidden) while the price line and its pill keep showing where the price is.
  const dotStyle = useAnimatedStyle(() => {
    const x = viewX(liveX.get(), plotLeft, view.zoom.get(), view.shift.get());
    const inView = x >= plotLeft - LIVE_DOT / 2 && x <= plotRight + LIVE_DOT / 2 ? 1 : 0;
    return {
      opacity: shown.get() * (1 - scrubbing.get()) * inView,
      transform: [{ translateX: x - LIVE_DOT / 2 }, { translateY: liveY.get() - LIVE_DOT / 2 }],
    };
  });
  const tone = series.up ? light.chart.up : light.chart.down;
  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.liveLine, lineStyle]}>
        <Svg height={PILL_HEIGHT} style={styles.liveRule} width={Math.max(series.width - insets.right, 0)}>
          <Line stroke={tone} strokeDasharray="3 5" strokeLinecap="round" strokeWidth={1.5} x1={0} x2={series.width} y1={PILL_HEIGHT / 2} y2={PILL_HEIGHT / 2} />
        </Svg>
        <View style={[styles.pill, { minWidth: insets.right - spacing.xxs, backgroundColor: series.up ? light.chart.pillUp : light.chart.pillDown }]}>
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.pillText}>{series.lastLabel}</Text>
        </View>
      </Animated.View>
      {showDot && (
        <Animated.View pointerEvents="none" style={[styles.liveAnchor, dotStyle]}>
          <LiveDot color={tone} reduceMotion={reduceMotion} />
        </Animated.View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  // Price labels down the right edge: 6.78:1 on the page.
  levelBox: { position: 'absolute', right: 0 },
  level: { ...typography.caption, textAlign: 'right', color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  liveLine: { position: 'absolute', top: 0, left: 0, right: 0, height: PILL_HEIGHT, flexDirection: 'row', alignItems: 'center' },
  liveRule: { position: 'absolute', left: 0, top: 0 },
  // The live price on a pill in the price ink at the right edge: white 5.64:1 / 5.80:1 on it.
  // Grows with the live price (never cut); updated every tick, so a capped plain line, not a measured fit.
  pill: {
    position: 'absolute',
    right: 0,
    flexShrink: 0,
    height: PILL_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
  },
  pillText: { ...typography.eyebrow, letterSpacing: 0, color: light.chart.pillInk, textAlign: 'center', fontVariant: ['tabular-nums'] },
  liveAnchor: { position: 'absolute', top: 0, left: 0, width: LIVE_DOT, height: LIVE_DOT },
});
