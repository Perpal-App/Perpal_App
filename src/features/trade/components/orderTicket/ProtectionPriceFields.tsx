import { StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, light, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/** One trigger price: typed after a `$`, decimals only, tabular. Shared by the ticket and the position card. */
export function ProtectionPriceInput({ editable = true, label, onChange, value }: {
  readonly editable?: boolean;
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly value: string;
}) {
  return (
    <View style={styles.inputRow}>
      <Text style={[styles.currency, value === '' && styles.currencyEmpty]}>$</Text>
      <TextInput
        accessibilityLabel={`${label} price`}
        editable={editable}
        inputMode="decimal"
        maxLength={24}
        onChangeText={(text) => {
          const decimal = text.replace(',', '.');
          if (/^\d*(?:\.\d*)?$/u.test(decimal)) onChange(decimal);
        }}
        placeholder="Optional"
        placeholderTextColor={colors.textMuted}
        selectionColor={light.focus}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: dp(2) },
  currency: { ...typography.priceInput, color: colors.textPrimary },
  currencyEmpty: { color: colors.textMuted },
  // Inter SemiBold 20, 15.2:1 on the field; the placeholder muted (5.3:1).
  input: { ...typography.priceInput, flex: 1, minHeight: dp(44), padding: 0, color: colors.textPrimary },
});
