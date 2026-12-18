import { useIsFocused } from 'expo-router';
import { useLayoutEffect, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming, type SharedValue,
} from 'react-native-reanimated';

import { ROUND_SECONDS } from '@/integrations/perps-arena/game';
import { useAppActive } from '@/navigation/useAppActive';
import { dp, light, motion, radii } from '@/theme/tokens';

import type { PlotPoint } from '../markSeries';

const THICKNESS = dp(2.5);
const TIP = dp(8);
const UNIT = dp(2);

// A fixed number of slots keeps each new segment collapsed at the old tip until a mark arrives.
// Range changes move the history and the tip together, without rebuilding paths on each frame.
function coordinates(points: PlotPoint[]) {
  const values: number[] = [];
  for (let i = 0; i <= ROUND_SECONDS; i++) {
    const p = points[Math.min(i, points.length - 1)]!;
    values.push(p.x, p.y);
  }
  return values;
}

type Part = { xy: SharedValue<number[]>; index: number };

function Segment({ xy, index }: Part) {
  const segment = useAnimatedStyle(() => {
    const v = xy.get();
    const i = index * 2;
    const x = v[i - 2]!;
    const y = v[i - 1]!;
    const dx = v[i]! - x;
    const dy = v[i + 1]! - y;
    return {
      transform: [
        { translateX: x + dx / 2 }, { translateY: y + dy / 2 },
        { rotateZ: Math.atan2(dy, dx) + 'rad' },
        { scaleX: (Math.sqrt(dx * dx + dy * dy) + 1) / UNIT },
      ],
    };
  });
  return <Animated.View style={[styles.segment, segment]} />;
}

function Sample({ xy, index }: Part) {
  const position = useAnimatedStyle(() => ({
    transform: [{ translateX: xy.get()[index * 2]! }, { translateY: xy.get()[index * 2 + 1]! }],
  }));
  return <Animated.View style={[styles.join, position]} />;
}

export function MarkLine({ points, live }: { points: PlotPoint[]; live: boolean }) {
  const active = useAppActive();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const target = useMemo(() => coordinates(points), [points]);
  const xy = useSharedValue(target);
  const pulse = useSharedValue(1);
  const tip = points[points.length - 1]!;
  const animate = active && focused && !reduced && live;

  useLayoutEffect(() => {
    xy.set(animate && tip.adjacent ? withTiming(target, { duration: motion.chart.glideMs }) : target);
    if (animate) {
      pulse.set(0);
      pulse.set(withTiming(1, { duration: motion.chart.revealMs }));
    } else pulse.set(1);
    return () => { cancelAnimation(xy); cancelAnimation(pulse); };
  }, [animate, pulse, target, tip.adjacent, xy]);

  const position = useAnimatedStyle(() => ({
    transform: [{ translateX: xy.get()[ROUND_SECONDS * 2]! }, { translateY: xy.get()[ROUND_SECONDS * 2 + 1]! }],
  }));
  const spark = useAnimatedStyle(() => ({
    opacity: (1 - pulse.get()) * 0.5,
    transform: [{ scale: 1 + (motion.chart.pulseScale - 1) * pulse.get() }],
  }));

  return (
    <>
      {points.map((p, index) => p.adjacent && <Segment key={p.tick} xy={xy} index={index} />)}
      {points.slice(0, -1).map((p, index) => <Sample key={p.tick} xy={xy} index={index} />)}
      <Animated.View style={[styles.tip, position]}>
        <Animated.View style={[styles.halo, spark]} />
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  segment: {
    position: 'absolute', top: -THICKNESS / 2, left: -UNIT / 2,
    height: THICKNESS, width: UNIT, backgroundColor: light.link,
  },
  join: {
    position: 'absolute', top: -THICKNESS / 2, left: -THICKNESS / 2,
    height: THICKNESS, width: THICKNESS, backgroundColor: light.link, borderRadius: radii.pill,
  },
  tip: {
    position: 'absolute', top: -TIP / 2, left: -TIP / 2,
    width: TIP, height: TIP, backgroundColor: light.link, borderRadius: radii.pill,
  },
  halo: { ...StyleSheet.absoluteFill, backgroundColor: light.link, borderRadius: radii.pill },
});
