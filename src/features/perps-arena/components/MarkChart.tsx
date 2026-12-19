import { useIsFocused } from 'expo-router';
import { memo, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Animated, {
  cancelAnimation, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming,
} from 'react-native-reanimated';

import { formatPerpPrice } from '@/domain/money/amount';
import { Loader } from '@/components/feedback/Loader';
import { LIVE_CHART_HEIGHT, MarketPriceChart } from '@/features/trade/arena';
import { ARENA_MARKET, SIDE_SECONDS, type GameView, type LiveCandle } from '@/integrations/perps-arena/game';
import { useAppActive } from '@/navigation/useAppActive';
import { dp, light, spacing, typography } from '@/theme/tokens';

import { arenaCandles } from '../markSeries';
import { MoodBurst } from './MoodBurst';
import { PnlBadge } from './PnlBadge';

const noHistory: never[] = [];
const fixed = () => undefined;

type Props = {
  game: GameView;
  countdown: number;
  opensAt: number | null;
  started: boolean;
  live: boolean;
  /** Your PnL in microdollars, for the badge on the plot. */
  pnl: string;
  waiting: string;
  children?: ReactNode;
};

function sameMarks(a: LiveCandle[], b: LiveCandle[]) {
  return a === b || (a.length === b.length && a.every((bar, i) => {
    const other = b[i]!;
    return bar.timeMs === other.timeMs && bar.close === other.close;
  }));
}

type LineProps = { market: GameView['market']; marks: LiveCandle[]; live: boolean; paused: boolean };

const PriceLine = memo(function PriceLine({ market, marks, live, paused }: LineProps) {
  const last = marks.at(-1);
  const ticks = marks.map(({ timeMs, close }) => ({ t: timeMs, v: Number(close) / 1e6 }));
  return (
    <MarketPriceChart
      fixedSeconds
      paused={paused}
      candles={noHistory}
      liveAt={last?.timeMs ?? 0}
      livePrice={live ? ticks.at(-1)?.v ?? null : null}
      livePriceText={live && last ? formatPerpPrice({ baseUnits: BigInt(last.close), decimals: 6 }) : null}
      liveTicks={ticks}
      mode="line"
      range="LIVE"
      status="ready"
      title={(market ?? ARENA_MARKET) + '-PERP'}
      onModeChange={fixed}
      onRangeChange={fixed}
    />
  );
}, (a, b) => a.live === b.live && a.paused === b.paused && a.market === b.market && sameMarks(a.marks, b.marks));

// Arm an instantaneous swap on the UI thread. The delay is the real deadline,
// not motion. Reduced motion must never skip the five-second choice window.
function useChartVisibility(started: boolean, deadline: number | null) {
  const open = useSharedValue(started ? 1 : 0);
  useLayoutEffect(() => {
    if (started) open.set(1);
    else if (deadline === null) open.set(0);
    else {
      const remaining = Math.max(0, deadline - performance.now());
      open.set(withDelay(remaining, withTiming(1, { duration: 0 }), ReduceMotion.Never));
    }
    return () => cancelAnimation(open);
  }, [deadline, open, started]);
  const chart = useAnimatedStyle(() => ({ opacity: started ? 1 : open.get() }));
  const setup = useAnimatedStyle(() => ({ opacity: started ? 0 : 1 - open.get() }));
  return { chart, setup };
}

export const MarkChart = memo(function MarkChart({
  game, countdown, opensAt, started, live, pnl, waiting, children,
}: Props) {
  const focused = useIsFocused();
  const active = useAppActive();
  const visible = focused && active;
  const finalCount = countdown > 0 && countdown <= 3;
  const deadline = visible && countdown > 0 && countdown <= SIDE_SECONDS ? opensAt : null;
  const layers = useChartVisibility(started, deadline);
  // Reserve and measure the empty canvas only. No setup quote, path, live dot
  // or scrolling animation can run under the setup screen or the picker.
  const marks = started ? arenaCandles(game) : noHistory;
  return (
    <View style={styles.plot}>
      <Animated.View accessibilityElementsHidden={!started}
        importantForAccessibility={started ? 'auto' : 'no-hide-descendants'}
        pointerEvents={started && marks.length ? 'auto' : 'none'} style={layers.chart}>
        <PriceLine market={game.market} marks={marks} live={started && live} paused={!started || !visible} />
        {started && (
          <View pointerEvents="none" style={styles.badgeBand}>
            <MoodBurst pnl={pnl} />
            <PnlBadge pnl={pnl} />
            {!marks.length && (
              <View style={styles.overlay}>
                <Text accessibilityLiveRegion="polite" style={styles.waiting}>{waiting}</Text>
              </View>
            )}
          </View>
        )}
      </Animated.View>
      {!started && (
        <Animated.View style={[styles.overlay, !!children && styles.picker, layers.setup]} accessibilityLiveRegion="polite">
          {children ?? (finalCount ? (
            <Text style={styles.digit}>{countdown}</Text>
          ) : countdown > 0 ? (
            <Text style={styles.title}>Set up your trade</Text>
          ) : <Loader accessibilityLabel={waiting} />)}
        </Animated.View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  plot: { minHeight: dp(280), justifyContent: 'center' },
  waiting: { ...typography.caption, color: light.textSecondary, textAlign: 'center' },
  // Exactly over the canvas, the badge 8 in from its top on the plot's left edge (the price labels are on the right).
  badgeBand: {
    position: 'absolute', left: 0, right: 0, bottom: 0, height: LIVE_CHART_HEIGHT,
    alignItems: 'flex-start', paddingTop: spacing.xs,
  },
  overlay: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  picker: { alignItems: 'stretch' },
  digit: { ...typography.balance, fontVariant: ['tabular-nums'], color: light.link },
  title: { ...typography.cardHeading, color: light.text, textAlign: 'center' },
});
