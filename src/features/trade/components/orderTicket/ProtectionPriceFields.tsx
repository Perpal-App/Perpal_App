import { StyleSheet, TextInput, View } from 'react-native';

import { CardField } from '@/features/portfolio/public';
import type { PhoenixProtectionPrices } from '@/integrations/perps/phoenix/phoenixProtectionInstructions';
import { colors, spacing, typography } from '@/theme/tokens';

const FIELDS = [
  { key: 'takeProfit', label: 'Take-profit price' },
  { key: 'stopLoss', label: 'Stop-loss price' },
] as const;

export function ProtectionPriceFields({ editable = true, onChange, prices }: {
  readonly editable?: boolean;
  readonly onChange: (prices: PhoenixProtectionPrices) => void;
  readonly prices: PhoenixProtectionPrices;
}) {
  return (
    <View style={styles.fields}>
      {FIELDS.map(({ key, label }) => (
        <CardField key={key} label={label}>
          <TextInput
            accessibilityLabel={label}
            editable={editable}
            inputMode="decimal"
            maxLength={24}
            onChangeText={(value) => {
              const decimal = value.replace(',', '.');
              if (/^\d*(?:\.\d*)?$/u.test(decimal)) onChange({ ...prices, [key]: decimal });
            }}
            placeholder="Optional"
            placeholderTextColor={colors.textSecondary}
            style={styles.input}
            value={prices[key]}
          />
        </CardField>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.xs },
  input: { ...typography.body, minHeight: 44, color: colors.textPrimary, fontVariant: ['tabular-nums'], padding: 0 },
});
