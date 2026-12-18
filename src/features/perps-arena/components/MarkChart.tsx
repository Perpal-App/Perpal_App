import { memo, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Rect } from 'react-native-svg';

import { ChartModeToggle } from '@/features/trade/arena';
import { ROUND_SECONDS, type MarkRange } from '@/integrations/perps-arena/game';
import { dp, interfaceType, light, spacing } from '@/theme/tokens';

import { markBars, markSeries } from '../markSeries';
import { MarkLine } from './MarkLine';

/** Retain all significant decimals when scores or prices differ by less than a cent. */
export function dollars(micros: string) {
  const raw = micros.padStart(7, '0');
  const units = raw.slice(0, -6).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = raw.slice(-6).replace(/0+$/, '').padEnd(2, '0');
  return '$' + units + '.' + cents;
}

const HEIGHT = dp(140);
const PAD = dp(12);
type Props = {
  prices: string[]; ticks: number[] | undefined; ranges: MarkRange[] | undefined; live: boolean; waiting: string;
};

function Chart({ prices, ticks, ranges, live, waiting }: Props) {
  const [mode, setMode] = useState<'line' | 'candle'>('line');
  const [width, setWidth] = useState(0);
  const { points, low, high } = useMemo(() => markSeries(
    prices, ticks, width, HEIGHT, PAD, mode === 'candle' ? ranges : undefined,
  ), [mode, prices, ranges, ticks, width]);
  const last = prices.at(-1);
  const bar = Math.max(dp(2), (width - 2 * PAD) / ROUND_SECONDS * 0.7);
  const label = last
    ? 'Phoenix SOL-PERP, one-second ' + (mode === 'line' ? 'line' : 'candles') +
      '. Low ' + dollars(String(low)) + ', high ' + dollars(String(high)) + '.'
    : waiting;

  return (
    <View style={styles.chart}>
      <View style={styles.row}>
        <Text style={styles.price}>{last ? dollars(last) : '—'}</Text>
        <View style={styles.controls}>
          <Text style={styles.tick}>1s</Text>
          <ChartModeToggle mode={mode} onChange={setMode} />
        </View>
      </View>
      <View accessible accessibilityRole="image" accessibilityLabel={label}
        onLayout={event => setWidth(event.nativeEvent.layout.width)} style={styles.plot}>
        {width > 2 * PAD && (
          <Svg width={width} height={HEIGHT} style={StyleSheet.absoluteFill}>
            {[PAD, HEIGHT / 2, HEIGHT - PAD].map(y => (
              <Line key={y} x1={0} x2={width} y1={y} y2={y} stroke={light.separator} strokeWidth={StyleSheet.hairlineWidth} />
            ))}
            {mode === 'candle' && markBars(points).map(candle => {
              const ink = candle.change > 0 ? light.positive : candle.change < 0 ? light.negative : light.textSecondary;
              return (
                <G key={candle.tick}>
                  <Line x1={candle.x} x2={candle.x} y1={candle.top} y2={candle.bottom} stroke={ink} strokeWidth={dp(1.5)} />
                  <Rect width={bar} height={Math.max(dp(2), candle.height)} fill={ink}
                    x={candle.x - bar / 2} y={candle.y - Math.max(0, dp(2) - candle.height) / 2} />
                </G>
              );
            })}
          </Svg>
        )}
        {last && width > 2 * PAD && mode === 'line' && <MarkLine points={points} live={live} />}
        {!last && <Text style={styles.waiting}>{waiting}</Text>}
      </View>
      <View style={styles.row}>
        <Text style={styles.tick}>0s</Text>
        <Text style={styles.tick}>15s</Text>
        <Text style={styles.tick}>{ROUND_SECONDS}s</Text>
      </View>
    </View>
  );
}

// Unchanged lobby polls must not restart the live-line animation.
export const MarkChart = memo(Chart, (a, b) => a.live === b.live && a.waiting === b.waiting &&
  a.prices.length === b.prices.length && a.prices.every((p, i) => p === b.prices[i] && a.ticks?.[i] === b.ticks?.[i] &&
    a.ranges?.[i]?.low === b.ranges?.[i]?.low && a.ranges?.[i]?.high === b.ranges?.[i]?.high));

const styles = StyleSheet.create({
  chart: { gap: spacing.xxs },
  plot: { height: HEIGHT, justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  price: { ...interfaceType.figureLarge, color: light.text },
  tick: { ...interfaceType.figureCaption, color: light.textSecondary },
  waiting: { ...interfaceType.body, color: light.textSecondary, backgroundColor: light.sheet, textAlign: 'center' },
});
