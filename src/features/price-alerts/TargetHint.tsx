import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import type { AlertDirection } from '@/integrations/price-alerts/protocol';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';
import type { TargetMove } from './alertDisplay';

const LINE = dp(26);
const ICON = dp(14);
const CAP = textCap(1.15);

/**
 * The line under an alert's target, always held at one height so the field never jumps:
 * - a move: its percent on a key in its side's colour (green up, red down) with the 3D arrow, then the
 *   move in dollars in that colour's ink, then `from now`;
 * - already past it: a gold `Already above` key, then when it alerts;
 * - the same as now, or nothing yet (no price or no target): quiet text, or an empty line.
 * One line: the trailing words shrink to fit before anything wraps.
 */
export const TargetHint = memo(function TargetHint({ direction, move, reached }: {
  readonly direction: AlertDirection;
  readonly move: TargetMove | null;
  readonly reached: boolean;
}) {
  if (reached) {
    return (
      <Line label={`Already ${direction} this. Alerts when it next crosses.`}>
        <View style={[styles.key, { backgroundColor: light.filterTone.gold.fill }]}>
          <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={[styles.keyText, { color: light.filterTone.gold.ink }]}>
            {`Already ${direction}`}
          </Text>
        </View>
        <FitText containerStyle={styles.rest} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.restText}>
          Alerts when it next crosses
        </FitText>
      </Line>
    );
  }
  if (move === null) return <Line label="" />;
  if (move.side === 'same') {
    return (
      <Line label="Same as now">
        <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={styles.restText}>Same as now</Text>
      </Line>
    );
  }
  const tone = move.side === 'up' ? light.filterTone.green : light.filterTone.red;
  const sign = move.side === 'up' ? '+' : '−';
  return (
    <Line label={`${move.percent} ${move.side === 'up' ? 'above' : 'below'} now, ${sign}${move.change}`}>
      <View style={[styles.key, { backgroundColor: tone.fill }]}>
        <Icon3D grounded name={move.side === 'up' ? 'up' : 'down'} size={ICON} />
        <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={[styles.keyText, { color: tone.ink }]}>{move.percent}</Text>
      </View>
      <FitText containerStyle={styles.rest} maxFontSizeMultiplier={CAP} minScale={0.8} style={styles.restText}>
        <Text style={[styles.change, { color: tone.ink }]}>{`${sign}${move.change}`}</Text>
        {' from now'}
      </FitText>
    </Line>
  );
});

function Line({ children, label }: { readonly children?: ReactNode; readonly label: string }) {
  return (
    <View
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      accessible={label.length > 0}
      style={styles.line}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { minHeight: LINE, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // A pastel key in its side's colour on the field's grey, its ink 4.9:1 or more on the fill.
  key: {
    flexShrink: 0,
    height: LINE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
  },
  keyText: { ...typography.tileChip },
  rest: { flexShrink: 1, alignSelf: 'center' },
  // 13 in the secondary ink, 4.8:1 on the field; the dollars in their side's ink, semibold.
  restText: { ...typography.caption, fontSize: typography.tileChip.fontSize, color: light.textSecondary },
  change: { ...typography.tileChip },
});
