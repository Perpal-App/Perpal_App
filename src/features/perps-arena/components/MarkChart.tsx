import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { ROUND_SECONDS } from '@/integrations/perps-arena/game';
import { colors, dp, interfaceType, light, spacing, typography } from '@/theme/tokens';

/** The exact six decimal places are retained whenever they distinguish prices or scores. */
export function dollars(micros: string) {
  const raw = micros.padStart(7, '0');
  const units = raw.slice(0, -6).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = raw.slice(-6).replace(/0+$/, '').padEnd(2, '0');
  return '$' + units + '.' + cents;
}

export function MarkChart({ prices }: { prices: string[] }) {
  const last = prices[prices.length - 1];
  if (!last) return null;
  // Convert for screen coordinates only. The server has already scored these exact marks.
  const values = prices.map(Number);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const points = values.map((value, index) => ({
    x: 6 + index * (288 / ROUND_SECONDS),
    y: high === low ? 52 : 96 - (value - low) * 88 / (high - low),
  }));
  const tip = points[points.length - 1]!;
  const path = points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
  return (
    <View style={styles.chart}>
      <Text style={styles.price}>{dollars(last)}</Text>
      <View accessible accessibilityRole="image"
        accessibilityLabel={`Phoenix SOL-PERP, one-second marks. Low ${dollars(String(low))}, high ${dollars(String(high))}.`}>
        <Svg width="100%" height={dp(108)} viewBox="0 0 300 104" preserveAspectRatio="none">
          {points.length > 1 && (
            <Path d={path} stroke={light.link} fill="none" strokeWidth={2.5} strokeLinejoin="round" />
          )}
          <Circle cx={tip.x} cy={tip.y} r={4} fill={light.link} />
        </Svg>
      </View>
      <View style={styles.axis}>
        <Text style={styles.tick}>0s</Text>
        <Text style={styles.tick}>15s</Text>
        <Text style={styles.tick}>{ROUND_SECONDS}s</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: spacing.xxs },
  price: { ...interfaceType.figureLarge, color: light.text },
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  tick: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
