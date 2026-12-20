import { useLayoutEffect, useRef } from 'react';
import {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { dp, motion } from '@/theme/tokens';
import type { ChartView } from './ChartLayer';
import type { ChartSeries } from './chartSeries';
import { viewX } from './chartZoom';

export type LineFeed = {
  readonly at: number;
  readonly glide: boolean;
  readonly liveY: SharedValue<number>;
  readonly scrubbing: SharedValue<number>;
};

export const SEGMENT_WIDTH = dp(24);
export const SEGMENT_HEIGHT = dp(3);
const GLIDE = { duration: motion.chart.glideMs, easing: Easing.out(Easing.cubic) } as const;

/**
 * Scroll the settled curve at the pace of the source timestamps. Only the
 * last segment changes length and direction. Its end shares the exact same
 * screen coordinate as the price marker, including same-second revisions.
 */
export function useLineScroll(series: ChartSeries, view: ChartView, feed: LineFeed) {
  const { at, glide, liveY, scrubbing } = feed;
  const { zoom, shift } = view;
  const { lastX, plotLeft, height, xs, ys } = series;
  const fromX = xs.at(-2) ?? lastX;
  const fromY = ys.at(-2) ?? series.lastY;
  const { middle, perPixel } = series.scale ?? { middle: 0, perPixel: 1 };
  const previous = useRef(at);
  const drawnAt = useSharedValue(at);
  const centerPrice = useSharedValue(middle);
  const unit = useSharedValue(perPixel);

  useLayoutEffect(() => {
    const interval = at - previous.current;
    previous.current = at;
    // Snap on first display, resume and gaps. Never play a backlog of marks.
    drawnAt.set(glide && interval > 0 && interval <= 1_000
      ? withTiming(at, { duration: interval, easing: Easing.linear })
      : at);
  }, [at, drawnAt, glide]);
  useLayoutEffect(() => {
    centerPrice.set(glide ? withTiming(middle, GLIDE) : middle);
    unit.set(glide ? withTiming(perPixel, GLIDE) : perPixel);
  }, [centerPrice, glide, middle, perPixel, unit]);

  // During a gesture, match the scrubber's unanimated coordinates exactly.
  const frame = useDerivedValue(() => {
    if (!glide || scrubbing.get() > 0 || zoom.get() !== 1) return { x: 0, y: 0, scale: 1 };
    const remaining = Math.max(0, Math.min(1, (at - drawnAt.get()) / 1_000));
    return {
      x: (lastX - fromX) * remaining,
      y: (centerPrice.get() - middle) / unit.get(),
      scale: perPixel / unit.get(),
    };
  });
  const history = useAnimatedStyle(() => {
    const { x, y, scale } = frame.get();
    return { transform: [{ translateX: x }, { translateY: y }, { scaleY: scale }] };
  });
  const segment = useAnimatedStyle(() => {
    const { x, y, scale } = frame.get();
    const x0 = viewX(fromX, plotLeft, zoom.get(), shift.get()) + x;
    const y0 = height / 2 + (fromY - height / 2) * scale + y;
    const x1 = viewX(lastX, plotLeft, zoom.get(), shift.get());
    const y1 = liveY.get();
    const length = Math.hypot(x1 - x0, y1 - y0);
    return {
      transform: [
        { translateX: (x0 + x1 - SEGMENT_WIDTH) / 2 },
        { translateY: (y0 + y1 - SEGMENT_HEIGHT) / 2 },
        { rotate: Math.atan2(y1 - y0, x1 - x0) + 'rad' },
        { scaleX: length / SEGMENT_WIDTH },
      ],
    };
  });
  return { history, segment };
}
