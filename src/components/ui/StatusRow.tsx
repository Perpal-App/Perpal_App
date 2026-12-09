import { StyleSheet, Text, View, type DimensionValue } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { colors, spacing, typography } from '@/theme/tokens';
import { FitText } from '@/components/ui/FitText';

export function StatusRow({
  label,
  value,
  selectable = false,
  singleLine = false,
  tone = 'plain',
}: {
  readonly label: string;
  readonly value: string;
  readonly selectable?: boolean;
  readonly singleLine?: boolean;
  readonly tone?: 'negative' | 'plain' | 'positive';
}) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.row, singleLine ? styles.singleLineRow : null]}
    >
      <Text numberOfLines={singleLine ? 1 : undefined} style={styles.label}>
        {label}
      </Text>
      {singleLine ? (
        // The value takes the room after the label and shrinks a little to keep to one line.
        <FitText
          containerStyle={styles.fitValue}
          minScale={0.75}
          selectable={selectable}
          style={[styles.value, tone === 'positive' && styles.positive, tone === 'negative' && styles.negative]}
        >
          {value}
        </FitText>
      ) : (
        <Text
          numberOfLines={selectable ? undefined : 2}
          selectable={selectable}
          style={[
            styles.value,
            tone === 'positive' && styles.positive,
            tone === 'negative' && styles.negative,
          ]}
        >
          {value}
        </Text>
      )}
    </View>
  );
}

/**
 * A `StatusRow` whose data has not arrived yet.
 *
 * Lives beside the real row and shares its layout, so a screen can show the shape of
 * what is coming and then drop the values in without anything moving. Widths are
 * callers' business: varying them is what stops a column of these reading as a grid.
 */
export function StatusRowSkeleton({
  labelWidth,
  valueWidth,
}: {
  readonly labelWidth: DimensionValue;
  readonly valueWidth: DimensionValue;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.row}
    >
      <SkeletonText role="bodyCompact" width={labelWidth} />
      <SkeletonText align="right" role="bodyCompact" width={valueWidth} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  singleLineRow: { alignItems: 'center' },
  fitValue: { flex: 1 },
  label: {
    ...typography.bodyCompact,
    flexShrink: 0,
    color: colors.textMuted,
  },
  value: {
    ...typography.bodyCompact,
    flex: 1,
    color: colors.textPrimary,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  positive: { color: colors.positive },
  negative: { color: colors.negative },
});
