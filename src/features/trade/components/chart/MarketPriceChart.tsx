import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View, type LayoutChangeEvent, type TextInputProps } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Loader } from '@/components/feedback/Loader';
import { RollingText } from '@/components/motion/RollingText';
import { LiveEnd, RevealLayer } from '@/features/trade/components/chart/ChartReveal';
import { baseX, clampShift, viewX, ZOOM_MAX, ZOOM_OVERSHOOT } from '@/features/trade/components/chart/chartZoom';
import { ChartModeToggle, ChartRangeSelector } from '@/features/trade/components/chart/ChartRangeSelector';
import {
  buildChartSeries,
  type ChartInsets,
  type ChartMode,
  type ChartRange,
  type ChartSeries,
} from '@/features/trade/components/chart/chartSeries';
import type { LiveTick } from '@/features/trade/hooks/useLiveMarkPrice';
import type { MarketHistoryStatus } from '@/features/trade/hooks/usePhoenixMarketHistory';
import type { MarketCandle } from '@/integrations/perps/phoenix/phoenixHistory';
import { colors, light, motion, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const CANVAS_HEIGHT = dp(260);
/** The fixed one-second canvas's height (exported so an overlay can sit on the plot, as Arena's PnL badge does). */
export const LIVE_HEIGHT = dp(148);
/** Room on the right for the price labels and the live pill, and at the foot for the times. */
// No time labels along the foot any more, so the plot runs nearly to the canvas's bottom edge.
const INSETS: ChartInsets = { top: 12, right: 72, bottom: 12, left: 0 };
const DOT = dp(14);
const RANGE_WORDS: Readonly<Record<ChartRange, string>> = {
  // Nothing beside a live move: the selected LIVE chip already says it. Read aloud as "live".
  LIVE: '',
  '1D': 'Past day',
  '1W': 'Past week',
  '1M': 'Past month',
  '3M': 'Past 3 months',
  ALL: 'All time',
};
const { chart } = motion;
const FADE_IN = { duration: chart.fadeInMs, easing: Easing.out(Easing.quad) } as const;
const GLIDE = { duration: chart.glideMs, easing: Easing.out(Easing.cubic) } as const;
const ZOOM_SETTLE = { duration: chart.fadeOutMs * 2, easing: Easing.out(Easing.cubic) } as const;

/**
 * The market's name, its live price and move, and its price as one bold line, straight on the page.
 *
 * Built for 60 fps with nothing heavy on it:
 * - The line (or the candles) is a static SVG per update. A new range or type draws itself in from
 *   the left (a travelling clip, transforms only) while the old one fades out; a live update redraws in place, and the live dot, the dashed
 *   price line and its pill glide to the new price on the UI thread.
 * - The price rolls digit by digit as it ticks. Drag across to scrub: the dot, the guide and the
 *   readout follow on the UI thread, the readout a native text set from per-point strings built once.
 * - `LIVE` extends the line with each streamed mark as it lands.
 * Reduced motion: no grow and no breathing; swaps and glides are instant.
 */
export const MarketPriceChart = memo(function MarketPriceChart({
  candles,
  fixedSeconds = false,
  paused = false,
  liveAt,
  livePrice,
  livePriceText,
  liveTicks,
  mode,
  onModeChange,
  onRangeChange,
  range,
  status,
  title,
}: {
  readonly candles: readonly MarketCandle[];
  /** A fixed one-second feed owns its interval and has no history selector. */
  readonly fixedSeconds?: boolean;
  /** Keep a covered live chart measured and current, with its motion stopped. */
  readonly paused?: boolean;
  readonly liveAt: number;
  /** The live mark, as a display float, so the line ends where the price is now. */
  readonly livePrice: number | null;
  /** The live mark formatted for the readout at rest. */
  readonly livePriceText: string | null;
  /** Streamed marks, which extend the line on `LIVE`. */
  readonly liveTicks: readonly LiveTick[];
  readonly mode: ChartMode;
  readonly onModeChange: (mode: ChartMode) => void;
  readonly onRangeChange: (range: ChartRange) => void;
  readonly range: ChartRange;
  readonly status: MarketHistoryStatus;
  /** The instrument's name ("Bitcoin"). */
  readonly title: string;
}) {
  const reduceMotion = useReducedMotion();
  const secondsLine = fixedSeconds && mode === 'line';
  const glide = !reduceMotion && !paused && (!secondsLine || livePrice !== null);
  const [width, setWidth] = useState(0);
  const series = useMemo(() => buildChartSeries({
    candles,
    height: fixedSeconds ? LIVE_HEIGHT : CANVAS_HEIGHT,
    fixedSeconds,
    insets: INSETS,
    live: livePrice,
    liveAt,
    mode,
    range,
    ticks: liveTicks,
    width,
  }), [candles, fixedSeconds, liveAt, livePrice, liveTicks, mode, range, width]);

  // The layer on screen and the one it replaced, so a new range can draw in over the old one fading
  // out. Each layer owns its animation (`RevealLayer`), so a new one is hidden on its first frame.
  const [current, setCurrent] = useState<ChartSeries | null>(null);
  const [previous, setPrevious] = useState<ChartSeries | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const revealing = !secondsLine && current !== null && revealedKey !== current.key;
  if (series !== null && series !== current) {
    if (current === null || series.key !== current.key) {
      if (current !== null) setPrevious(current);
      setCurrent(series);
    } else if (!revealing) {
      // A live update redraws in place, but never mid-reveal: it waits for the reveal to land, so the
      // moving drawing is never re-rasterised under the animation.
      setCurrent(series);
    }
  }
  const onRevealed = useCallback((key: string) => setRevealedKey(key), []);
  const onLeft = useCallback((key: string) => setPrevious((layer) => (layer?.key === key ? null : layer)), []);
  const currentKey = current?.key ?? null;
  // A range still loading dims the line on screen rather than blanking it.
  const waiting = series === null && current !== null && status === 'loading';
  const dim = useSharedValue(1);
  useEffect(() => {
    dim.set(withTiming(waiting ? 0.4 : 1, FADE_IN));
  }, [dim, waiting]);

  // The live end glides to each new price; a new range jumps there, under its own fade.
  const liveX = useSharedValue(0);
  const liveY = useSharedValue(0);
  const lastX = current?.lastX ?? 0;
  const lastY = current?.lastY ?? 0;
  useLayoutEffect(() => {
    if (currentKey === null) return;
    liveX.set(lastX);
    liveY.set(lastY);
    // Only the first placement of a range jumps; see the next effect for the glide.
  }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps -- placement on a new range only
  useLayoutEffect(() => {
    if (currentKey === null) return;
    liveX.set(glide ? withTiming(lastX, GLIDE) : lastX);
    liveY.set(glide ? withTiming(lastY, GLIDE) : lastY);
  }, [currentKey, lastX, lastY, liveX, liveY, glide]);

  // What the scrubber reads, copied to the UI thread once per update.
  const xs = useSharedValue<readonly number[]>([]);
  const ys = useSharedValue<readonly number[]>([]);
  const prices = useSharedValue<readonly string[]>([]);
  const times = useSharedValue<readonly string[]>([]);
  const changes = useSharedValue<readonly string[]>([]);
  const rising = useSharedValue<readonly number[]>([]);
  const idleChange = useSharedValue('');
  const idleUp = useSharedValue(1);
  const idleTime = useSharedValue(RANGE_WORDS[range]);
  useEffect(() => {
    if (current === null) return;
    xs.set(current.xs);
    ys.set(current.ys);
    prices.set(current.prices);
    times.set(current.times);
    changes.set(current.changes);
    rising.set(current.rising);
    idleChange.set(current.change);
    idleUp.set(current.up ? 1 : 0);
  }, [changes, current, idleChange, idleUp, prices, rising, times, xs, ys]);
  useEffect(() => {
    idleTime.set(RANGE_WORDS[range]);
  }, [idleTime, range]);

  // Zoom and pan, owned here and read by the drawing on the UI thread (`chartZoom`). Pinch to expand
  // or shrink any range around the fingers, move two fingers to pan along it, double-tap to fit it
  // again. A pinch past 1× stretches like a rubber band and springs back. A new range or type opens
  // fitted: the zoom eases back as the old drawing fades and the new one draws in.
  const zoom = useSharedValue(1);
  const shift = useSharedValue(0);
  const view = useMemo(() => ({ zoom, shift }), [shift, zoom]);
  const plotLeft = useSharedValue(INSETS.left);
  const plotWidth = useSharedValue(0);
  const pinching = useSharedValue(0);
  const pinchStart = useSharedValue({ zoom: 1, anchor: 0 });
  useEffect(() => {
    if (current === null) return;
    plotLeft.set(current.plotLeft);
    plotWidth.set(current.plotRight - current.plotLeft);
  }, [current, plotLeft, plotWidth]);
  useEffect(() => {
    if (currentKey === null) return;
    zoom.set(reduceMotion ? 1 : withTiming(1, ZOOM_SETTLE));
    shift.set(reduceMotion ? 0 : withTiming(0, ZOOM_SETTLE));
  }, [currentKey, reduceMotion, shift, zoom]);

  const scrub = useSharedValue(-1);
  const scrubbing = useSharedValue(0);
  const dotX = useSharedValue(0);
  const dotY = useSharedValue(0);
  const pan = useMemo(() => {
    const follow = (screenX: number) => {
      'worklet';
      const atX = xs.get();
      const atY = ys.get();
      const count = atX.length;
      if (count < 2) return;
      const left = plotLeft.get();
      const z = zoom.get();
      const s = shift.get();
      // The finger in base pixels, so the search runs over the layout as it was built.
      const x = baseX(screenX, left, z, s);
      // The last point at or before the finger, by binary search over the times' x positions.
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((atX[mid] as number) <= x) lo = mid;
        else hi = mid - 1;
      }
      const next = Math.min(lo + 1, count - 1);
      const x0 = atX[lo] as number;
      const x1 = atX[next] as number;
      const share = x1 > x0 ? Math.min(Math.max((x - x0) / (x1 - x0), 0), 1) : 0;
      scrub.set(share > 0.5 ? next : lo);
      dotX.set(viewX(Math.min(Math.max(x, atX[0] as number), atX[count - 1] as number), left, z, s));
      dotY.set((atY[lo] as number) * (1 - share) + (atY[next] as number) * share);
    };
    const endScrub = () => {
      'worklet';
      scrub.set(-1);
      scrubbing.set(withTiming(0, { duration: chart.dotOutMs }));
    };
    // One finger reads past prices.
    const read = Gesture.Pan()
      .maxPointers(1)
      .activeOffsetX([-6, 6])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        if (pinching.get() === 1) return;
        follow(event.x);
        scrubbing.set(withSpring(1, chart.dotPop));
        runOnJS(tick)();
      })
      .onUpdate((event) => {
        if (pinching.get() === 0) follow(event.x);
      })
      .onFinalize(endScrub);
    // Two fingers zoom about their midpoint and pan with it: the base x under the fingers when they
    // landed stays under them as they spread, pinch and move.
    const pinch = Gesture.Pinch()
      .onStart((event) => {
        pinching.set(1);
        endScrub();
        const z = zoom.get();
        pinchStart.set({ zoom: z, anchor: baseX(event.focalX, plotLeft.get(), z, shift.get()) });
      })
      .onUpdate((event) => {
        const start = pinchStart.get();
        const raw = start.zoom * event.scale;
        // Past either limit the pinch gives less and less, as a rubber band does.
        const z = raw < 1
          ? Math.max(1 - (1 - raw) * 0.35, ZOOM_OVERSHOOT)
          : raw > ZOOM_MAX ? ZOOM_MAX + (raw - ZOOM_MAX) * 0.2 : raw;
        const left = plotLeft.get();
        const width = plotWidth.get();
        zoom.set(z);
        const wanted = left + (start.anchor - left) * z - event.focalX;
        shift.set(z < 1 ? (width * (z - 1)) / 2 : clampShift(wanted, z, width));
      })
      .onFinalize(() => {
        pinching.set(0);
        const z = Math.min(Math.max(zoom.get(), 1), ZOOM_MAX);
        if (z !== zoom.get()) zoom.set(withSpring(z, chart.zoomSettle));
        const s = clampShift(shift.get(), z, plotWidth.get());
        if (s !== shift.get()) shift.set(withSpring(s, chart.zoomSettle));
      });
    // A double tap fits the whole range again.
    const fit = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(() => {
        zoom.set(withSpring(1, chart.zoomSettle));
        shift.set(withSpring(0, chart.zoomSettle));
      });
    return Gesture.Simultaneous(pinch, read, fit);
  }, [dotX, dotY, pinchStart, pinching, plotLeft, plotWidth, scrub, scrubbing, shift, xs, ys, zoom]);

  const scrubPriceProps = useAnimatedProps(() => {
    const text = prices.get()[Math.max(scrub.get(), 0)] ?? '';
    return { text, defaultValue: text } as TextInputProps;
  });
  const changeText = () => {
    'worklet';
    const index = scrub.get();
    return index < 0 ? idleChange.get() : changes.get()[index] ?? idleChange.get();
  };
  // One animated-props object per input: the up and the down line each get their own.
  const upChangeProps = useAnimatedProps(() => {
    const text = changeText();
    return { text, defaultValue: text } as TextInputProps;
  });
  const downChangeProps = useAnimatedProps(() => {
    const text = changeText();
    return { text, defaultValue: text } as TextInputProps;
  });
  const timeProps = useAnimatedProps(() => {
    const index = scrub.get();
    const text = index < 0 ? idleTime.get() : times.get()[index] ?? idleTime.get();
    return { text, defaultValue: text } as TextInputProps;
  });
  const isUp = () => {
    'worklet';
    const index = scrub.get();
    return index < 0 ? idleUp.get() : rising.get()[index] ?? idleUp.get();
  };
  const upStyle = useAnimatedStyle(() => ({ opacity: idleChange.get() === '' ? 0 : isUp() }));
  const downStyle = useAnimatedStyle(() => ({ opacity: idleChange.get() === '' ? 0 : 1 - isUp() }));
  // No range words beside the move: the label shows only while a finger reads a past price's time.
  const timeStyle = useAnimatedStyle(() => ({ opacity: scrub.get() < 0 ? 0 : 1 }));
  const restPriceStyle = useAnimatedStyle(() => ({ opacity: scrub.get() < 0 ? 1 : 0 }));
  const scrubPriceStyle = useAnimatedStyle(() => ({ opacity: scrub.get() < 0 ? 0 : 1 }));

  const guideStyle = useAnimatedStyle(() => ({ opacity: scrubbing.get(), transform: [{ translateX: dotX.get() - 0.75 }] }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: Math.min(scrubbing.get() * 2, 1),
    transform: [{ translateX: dotX.get() - DOT / 2 }, { translateY: dotY.get() - DOT / 2 }, { scale: scrubbing.get() }],
  }));
  const tone = current?.up === false ? light.chart.down : light.chart.up;
  const restPrice = livePriceText ?? current?.prices[current.prices.length - 1] ?? '';
  const priceSource = livePriceText !== null ? 'Mark price' : restPrice ? 'Last mark price' : 'Mark price unavailable';
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };

  return (
    <View style={styles.root}>
      <View accessibilityLabel={`${title}, ${priceSource}${restPrice ? `, ${restPrice}` : ''}${current === null ? '' : `, ${current.change} ${(RANGE_WORDS[range] || 'live').toLowerCase()}`}`} accessible style={styles.readout}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.source}>{fixedSeconds ? 'Phoenix · 1s' : priceSource}</Text>
        </View>
        <View style={styles.priceLine}>
          <Animated.View importantForAccessibility="no-hide-descendants" style={restPriceStyle}>
            <RollingText style={styles.price} text={restPrice || '--.--'} />
          </Animated.View>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrubPriceStyle]}>
            <AnimatedTextInput animatedProps={scrubPriceProps} editable={false} importantForAccessibility="no" style={styles.price} />
          </Animated.View>
        </View>
        <View style={styles.changeLine}>
          <View style={styles.change}>
            <Animated.View style={[StyleSheet.absoluteFill, upStyle]}>
              <AnimatedTextInput animatedProps={upChangeProps} editable={false} importantForAccessibility="no" style={[styles.changeText, styles.changeUp]} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, downStyle]}>
              <AnimatedTextInput animatedProps={downChangeProps} editable={false} importantForAccessibility="no" style={[styles.changeText, styles.changeDown]} />
            </Animated.View>
          </View>
          <AnimatedTextInput animatedProps={timeProps} defaultValue={RANGE_WORDS[range]} editable={false} importantForAccessibility="no" style={[styles.time, timeStyle]} />
        </View>
      </View>

      <GestureDetector gesture={pan}>
        <View
          accessibilityHint="Drag across the chart to read past prices. Pinch to zoom, double-tap to fit"
          accessibilityLabel={`${range === 'LIVE' ? 'Live' : range} ${mode === 'candle' ? 'candle' : 'price'} chart`}
          onLayout={onLayout}
          style={[styles.canvas, fixedSeconds && styles.liveCanvas]}
        >
          {[previous, current].map((layer) => (layer === null || (layer === previous && layer.key === current?.key) ? null : (
            <RevealLayer
              dim={dim}
              feed={secondsLine ? { at: liveAt, glide, liveY, scrubbing } : undefined}
              insets={INSETS}
              key={layer.key}
              leaving={layer !== current}
              onLeft={onLeft}
              onRevealed={onRevealed}
              reduceMotion={reduceMotion || secondsLine}
              series={layer}
              view={view}
            />
          )))}
          {current !== null && livePrice !== null ? (
            <LiveEnd
              dim={dim}
              insets={INSETS}
              instant={secondsLine}
              key={current.key}
              liveX={liveX}
              liveY={liveY}
              showDot={!fixedSeconds || secondsLine}
              reduceMotion={reduceMotion || paused}
              scrubbing={scrubbing}
              series={current}
              view={view}
            />
          ) : null}
          <Animated.View pointerEvents="none" style={[styles.guide, guideStyle]} />
          <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: tone }, dotStyle]} />
          {current === null && !secondsLine ? (
            <View pointerEvents="none" style={styles.status}>
              {status === 'error' ? <Text style={styles.statusText}>Chart unavailable right now.</Text> : <Loader />}
            </View>
          ) : null}
        </View>
      </GestureDetector>

      {!fixedSeconds && (
        <View style={styles.controls}>
          <ChartRangeSelector onSelect={onRangeChange} selected={range} />
          <ChartModeToggle mode={mode} onChange={onModeChange} />
        </View>
      )}
    </View>
  );
});

function tick() {
  void Haptics.selectionAsync();
}

const styles = StyleSheet.create({
  root: { gap: spacing.sm },
  readout: { gap: dp(2) },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: spacing.sm },
  // The name in the brand face and the price in the figure face, as the reference lays them out:
  // name, then the price large, then its move. 14.62:1 on the page.
  title: { ...typography.cardHeading, color: colors.textPrimary, includeFontPadding: false },
  source: { ...typography.caption, color: colors.textSecondary, includeFontPadding: false },
  // Full width, so the scrub price layered over the rolling one is never clipped.
  priceLine: { alignSelf: 'stretch' },
  price: {
    ...typography.balance,
    padding: 0,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  changeLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  change: { width: dp(208), height: typography.rowLabel.lineHeight },
  // The move in the price inks: up 4.87:1, down 5.01:1 on the page.
  changeText: { ...typography.rowLabel, padding: 0, fontVariant: ['tabular-nums'], includeFontPadding: false },
  changeUp: { color: colors.positive },
  changeDown: { color: colors.negative },
  // 6.78:1 on the page.
  time: { ...typography.caption, flex: 1, padding: 0, color: colors.textSecondary, includeFontPadding: false },
  // Clipped, so the reveal's travelling clip never draws past the canvas.
  canvas: { height: CANVAS_HEIGHT, marginTop: spacing.xs, overflow: 'hidden' },
  liveCanvas: { height: LIVE_HEIGHT, marginTop: 0 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  guide: {
    position: 'absolute',
    top: INSETS.top,
    bottom: INSETS.bottom,
    left: 0,
    width: 1.5,
    borderRadius: 1,
    backgroundColor: light.chart.rule,
  },
  dot: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 3,
    borderColor: light.chart.dotRing,
  },
  status: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // 6.78:1 on the page.
  statusText: { ...typography.bodyCompact, color: colors.textSecondary },
});
