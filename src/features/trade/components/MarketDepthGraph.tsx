import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedProps, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';
import { colors, light, motion } from '@/theme/tokens';

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** Cells per side: every book is sampled onto the same grid, so one update can morph into the next. */
export const DEPTH_CELLS = 40;
const HEIGHT = 72;
const BASELINE = HEIGHT - 1;
const RANGE = BASELINE - 4;

/**
 * The cumulative depth either side of the mid, as two staircases that morph from one book to the next.
 *
 * Each side arrives as `DEPTH_CELLS` heights (0 to 1, the share of the larger side's total resting
 * within each step out from the mid), so consecutive books have the same shape of data. An update
 * springs from wherever the drawing is now to the new heights on the UI thread, critically damped:
 * the steps rise and settle instead of jumping. Drawn at the canvas's measured width, edge to edge,
 * so the fills meet the card's sides and the strokes keep their weight.
 */
export function MarketDepthGraph({ asks, bids }: {
  readonly bids: readonly number[] | null;
  readonly asks: readonly number[] | null;
}) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const empty = EMPTY;
  const fromBids = useSharedValue<readonly number[]>(empty);
  const fromAsks = useSharedValue<readonly number[]>(empty);
  const toBids = useSharedValue<readonly number[]>(bids ?? empty);
  const toAsks = useSharedValue<readonly number[]>(asks ?? empty);
  const progress = useSharedValue(1);
  useEffect(() => {
    const p = progress.get();
    // Start from what is on screen now, mid-morph included, so a fast feed never restarts a step.
    fromBids.set(blend(fromBids.get(), toBids.get(), p));
    fromAsks.set(blend(fromAsks.get(), toAsks.get(), p));
    toBids.set(bids ?? empty);
    toAsks.set(asks ?? empty);
    progress.set(0);
    progress.set(reduceMotion ? 1 : withSpring(1, motion.orderBook.glide));
  }, [asks, bids, empty, fromAsks, fromBids, progress, reduceMotion, toAsks, toBids]);

  const mid = width / 2;
  const bidLine = useAnimatedProps(() => ({ d: stairs(blend(fromBids.get(), toBids.get(), progress.get()), mid, -1) }));
  const askLine = useAnimatedProps(() => ({ d: stairs(blend(fromAsks.get(), toAsks.get(), progress.get()), mid, 1) }));
  const bidFill = useAnimatedProps(() => ({ d: `${stairs(blend(fromBids.get(), toBids.get(), progress.get()), mid, -1)}V${BASELINE}H${mid}Z` }));
  const askFill = useAnimatedProps(() => ({ d: `${stairs(blend(fromAsks.get(), toAsks.get(), progress.get()), mid, 1)}V${BASELINE}H${mid}Z` }));
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    if (next !== width) setWidth(next);
  };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={onLayout} style={styles.graph}>
      {width === 0 ? null : (
        <Svg height={HEIGHT} width={width}>
          <AnimatedPath animatedProps={bidFill} fill={light.chart.up} fillOpacity={light.chart.fillOpacity} />
          <AnimatedPath animatedProps={askFill} fill={light.chart.down} fillOpacity={light.chart.fillOpacity} />
          <AnimatedPath animatedProps={bidLine} fill="none" stroke={light.chart.up} strokeLinejoin="round" strokeWidth={2} />
          <AnimatedPath animatedProps={askLine} fill="none" stroke={light.chart.down} strokeLinejoin="round" strokeWidth={2} />
          <Line stroke={light.chart.grid} strokeWidth={StyleSheet.hairlineWidth * 2} x1={0} x2={width} y1={BASELINE} y2={BASELINE} />
          <Line stroke={colors.borderStrong} strokeDasharray="3 4" strokeLinecap="round" x1={mid} x2={mid} y1={2} y2={BASELINE} />
        </Svg>
      )}
    </View>
  );
}

const EMPTY: readonly number[] = Array.from({ length: DEPTH_CELLS }, () => 0);

function blend(from: readonly number[], to: readonly number[], p: number): number[] {
  'worklet';
  const out: number[] = [];
  for (let index = 0; index < DEPTH_CELLS; index += 1) {
    const a = from[index] ?? 0;
    out.push(a + ((to[index] ?? 0) - a) * p);
  }
  return out;
}

/** One side's staircase out from the mid to its edge (`direction` -1 for bids, 1 for asks). */
function stairs(heights: readonly number[], mid: number, direction: -1 | 1): string {
  'worklet';
  let path = `M${mid.toFixed(1)},${BASELINE}`;
  for (let index = 0; index < DEPTH_CELLS; index += 1) {
    const y = BASELINE - (heights[index] ?? 0) * RANGE;
    const x = mid + direction * ((index + 1) / DEPTH_CELLS) * mid;
    path += `V${y.toFixed(1)}H${x.toFixed(1)}`;
  }
  return path;
}

const styles = StyleSheet.create({
  graph: { height: HEIGHT },
});
