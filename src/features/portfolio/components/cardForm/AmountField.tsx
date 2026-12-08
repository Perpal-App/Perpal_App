import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { CardChip } from '@/features/portfolio/components/cardForm/CardChip';
import { CardField, cardFieldStyles } from '@/features/portfolio/components/cardForm/CardField';
import { RollingAmountInput } from '@/features/portfolio/components/cardForm/RollingAmountInput';
import { spacing } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** The amount's line: tall enough for the token chip beside it, so the row never changes height. */
const VALUE_ROW_HEIGHT = dp(48);

/**
 * An amount being entered: label, a large tabular figure with the token beside it, and under it
 * what is available with Max. Both figures roll digit by digit as they change. Every line holds its height, so a balance landing or a figure being
 * typed never moves the card.
 */
export function AmountField({
  accessibilityLabel,
  available,
  availableWarning = false,
  decimals,
  editable,
  label,
  maxDisabled,
  onChange,
  onMax,
  note,
  token,
  value,
}: {
  readonly accessibilityLabel: string;
  /** What can be used, formatted with its symbol; null while it loads. */
  readonly available: string | null;
  /** The entry is more than is available. */
  readonly availableWarning?: boolean;
  /** The token's decimals, for cleaning the entry; null while unknown. */
  readonly decimals: number | null;
  readonly editable: boolean;
  readonly label: string;
  readonly maxDisabled: boolean;
  readonly note?: ReactNode;
  readonly onChange: (value: string) => void;
  readonly onMax: () => void;
  /** The token beside the figure: a selector or a static chip. */
  readonly token: ReactNode;
  readonly value: string;
}) {
  return (
    <CardField label={label}>
      <View style={styles.valueRow}>
        <RollingAmountInput
          accessibilityLabel={accessibilityLabel}
          decimals={decimals}
          editable={editable}
          onChange={onChange}
          value={value}
        />
        {token}
      </View>
      <View style={cardFieldStyles.foot}>
        {available === null ? (
          <SkeletonText role="caption" width={dp(140)} />
        ) : (
          <View accessibilityLiveRegion="polite" style={styles.hint}>
            <RollingText
              style={[cardFieldStyles.hint, availableWarning && cardFieldStyles.hintWarning]}
              text={available}
            />
          </View>
        )}
        <CardChip
          accessibilityHint="Fills in everything available"
          disabled={maxDisabled}
          label="Max"
          onPress={onMax}
        />
      </View>
      {note}
    </CardField>
  );
}

const styles = StyleSheet.create({
  valueRow: {
    minHeight: VALUE_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  hint: { flexShrink: 1, minWidth: 0 },
});
