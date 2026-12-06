import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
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

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const CANVAS_HEIGHT = 260;
/** Room on the right for the price labels and the live pill, and at the foot for the times. */
const INSETS: ChartInsets = { top: 12, right: 72, bottom: 28, left: 0 };
const DOT = 14;
const RANGE_WORDS: Readonly<Record<ChartRange, string>> = {
  LIVE: 'Live',
  '1D': 'Past day',
  '1W': 'Past week',
  '1M': 'Past month',
  '3M': 'Past 3 months',
  ALL: 'All time',
};
const { chart } = motion;
const FADE_IN = { duration: chart.fadeInMs, easing: Easing.out(Easing.quad) } as const;
const GLIDE = { duration: chart.glideMs, easing: Easing.out(Easing.cubic) } as const;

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
  const [width, setWidth] = useState(0);
  const series = useMemo(() => buildChartSeries({
    candles,
    height: CANVAS_HEIGHT,
    insets: INSETS,
    live: livePrice,
    liveAt,
    mode,
    range,
    ticks: liveTicks,
    width,
  }), [candles, liveAt, livePrice, liveTicks, mode, range, width]);

  // The layer on screen and the one it replaced, so a new range can draw in over the old one fading
  // out. Each layer owns its animation (`RevealLayer`), so a new one is hidden on its first frame.
  const [current, setCurrent] = useState<ChartSeries | null>(null);
  const [previous, setPrevious] = useState<ChartSeries | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const revealing = current !== null && revealedKey !== current.key;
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
  useEffect(() => {
    if (currentKey === null) return;
    liveX.set(lastX);
    liveY.set(lastY);
    // Only the first placement of a range jumps; see the next effect for the glide.
  }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps -- placement on a new range only
  useEffect(() => {
    if (currentKey === null) return;
    liveX.set(reduceMotion ? lastX : withTiming(lastX, GLIDE));
    liveY.set(reduceMotion ? lastY : withTiming(lastY, GLIDE));
  }, [currentKey, lastX, lastY, liveX, liveY, reduceMotion]);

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

  const scrub = useSharedValue(-1);
  const scrubbing = useSharedValue(0);
  const dotX = useSharedValue(0);
  const dotY = useSharedValue(0);
  const pan = useMemo(() => {
    const follow = (x: number) => {
      'worklet';
      const atX = xs.get();
      const atY = ys.get();
      const count = atX.length;
      if (count < 2) return;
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
      dotX.set(Math.min(Math.max(x, atX[0] as number), atX[count - 1] as number));
      dotY.set((atY[lo] as number) * (1 - share) + (atY[next] as number) * share);
    };
    return Gesture.Pan()
      .activeOffsetX([-6, 6])
      .failOffsetY([-14, 14])
      .onStart((event) => {
        follow(event.x);
        scrubbing.set(withSpring(1, chart.dotPop));
        runOnJS(tick)();
      })
      .onUpdate((event) => follow(event.x))
      .onFinalize(() => {
        scrub.set(-1);
        scrubbing.set(withTiming(0, { duration: chart.dotOutMs }));
      });
  }, [dotX, dotY, scrub, scrubbing, xs, ys]);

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
  const restPriceStyle = useAnimatedStyle(() => ({ opacity: scrub.get() < 0 ? 1 : 0 }));
  const scrubPriceStyle = useAnimatedStyle(() => ({ opacity: scrub.get() < 0 ? 0 : 1 }));

  const guideStyle = useAnimatedStyle(() => ({ opacity: scrubbing.get(), transform: [{ translateX: dotX.get() - 0.75 }] }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: Math.min(scrubbing.get() * 2, 1),
    transform: [{ translateX: dotX.get() - DOT / 2 }, { translateY: dotY.get() - DOT / 2 }, { scale: scrubbing.get() }],
  }));
  const tone = current?.up === false ? light.chart.down : light.chart.up;
  const restPrice = livePriceText ?? current?.prices[current.prices.length - 1] ?? '';
  const priceSource = livePriceText !== null ? 'Phoenix mark' : restPrice ? 'Phoenix mark delayed' : 'Phoenix mark unavailable';
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };

  return (
    <View style={styles.root}>
      <View accessibilityLabel={`${title}, ${priceSource}${restPrice ? `, ${restPrice}` : ''}${current === null ? '' : `, ${current.change} ${RANGE_WORDS[range].toLowerCase()}`}`} accessible style={styles.readout}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.source}>{priceSource}</Text>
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
          <AnimatedTextInput animatedProps={timeProps} defaultValue={RANGE_WORDS[range]} editable={false} importantForAccessibility="no" style={styles.time} />
        </View>
      </View>

      <GestureDetector gesture={pan}>
        <View
          accessibilityHint="Drag across the chart to read past prices"
          accessibilityLabel={`${range === 'LIVE' ? 'Live' : range} ${mode === 'candle' ? 'candle' : 'price'} chart`}
          onLayout={onLayout}
          style={styles.canvas}
        >
          {[previous, current].map((layer) => (layer === null || (layer === previous && layer.key === current?.key) ? null : (
            <RevealLayer
              dim={dim}
              insets={INSETS}
              key={layer.key}
              leaving={layer !== current}
              onLeft={onLeft}
              onRevealed={onRevealed}
              reduceMotion={reduceMotion}
              series={layer}
            />
          )))}
          {current !== null && livePrice !== null ? (
            <LiveEnd
              dim={dim}
              insets={INSETS}
              key={current.key}
              liveX={liveX}
              liveY={liveY}
              reduceMotion={reduceMotion}
              scrubbing={scrubbing}
              series={current}
            />
          ) : null}
          <Animated.View pointerEvents="none" style={[styles.guide, guideStyle]} />
          <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: tone }, dotStyle]} />
          {current === null ? (
            <View pointerEvents="none" style={styles.status}>
              {status === 'error' ? <Text style={styles.statusText}>Chart unavailable right now.</Text> : <Loader />}
            </View>
          ) : null}
        </View>
      </GestureDetector>

      <View style={styles.controls}>
        <ChartRangeSelector onSelect={onRangeChange} selected={range} />
        <ChartModeToggle mode={mode} onChange={onModeChange} />
      </View>
    </View>
  );
});

function tick() {
  void Haptics.selectionAsync();
}

const styles = StyleSheet.create({
  root: { gap: spacing.sm },
  readout: { gap: 2 },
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
  change: { width: 208, height: typography.rowLabel.lineHeight },
  // The move in the price inks: up 4.87:1, down 5.01:1 on the page.
  changeText: { ...typography.rowLabel, padding: 0, fontVariant: ['tabular-nums'], includeFontPadding: false },
  changeUp: { color: colors.positive },
  changeDown: { color: colors.negative },
  // 6.78:1 on the page.
  time: { ...typography.caption, flex: 1, padding: 0, color: colors.textSecondary, includeFontPadding: false },
  // Clipped, so the reveal's travelling clip never draws past the canvas.
  canvas: { height: CANVAS_HEIGHT, marginTop: spacing.xs, overflow: 'hidden' },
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
