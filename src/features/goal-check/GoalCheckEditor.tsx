import { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { goalPlanFromInput, type GoalPlan } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

export function GoalCheckEditor({ plan, onCancel, onSave }: {
  readonly plan: GoalPlan | null;
  readonly onCancel: () => void;
  readonly onSave: (plan: GoalPlan | null) => Promise<void>;
}) {
  const [expense, setExpense] = useState(plan === null || plan.expenseBaseUnits === 0n ? '' : inputAmount(plan.expenseBaseUnits));
  const [target, setTarget] = useState(plan === null ? '' : inputAmount(plan.targetBaseUnits));
  const [date, setDate] = useState(plan?.dueDate ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const save = async (remove = false) => {
    if (inFlight.current) return;
    let next: GoalPlan | null;
    try {
      next = remove ? null : goalPlanFromInput(expense, target, date);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check your goal details.');
      return;
    }

    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await onSave(next);
      Keyboard.dismiss();
    } catch {
      setError('Could not save your changes. Try again.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <View style={styles.form}>
      <GoalField label="Upcoming expense (optional, USDC)" value={expense} onChange={setExpense} editable={!saving} />
      <GoalField label="Goal amount (USDC)" value={target} onChange={setTarget} editable={!saving} />
      <GoalField label="Goal date" value={date} onChange={(value) => setDate(dateEntry(value))} editable={!saving} isDate />
      {error === null ? null : <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      <ChunkyButton label={saving ? 'Saving…' : 'Save goal'} disabled={saving} onPress={() => void save()} />
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={saving} onPress={onCancel} style={styles.control}>
          <Text style={styles.link}>Cancel</Text>
        </Pressable>
        {plan === null ? null : (
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save(true)} style={styles.control}>
            <Text style={styles.error}>Remove goal</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function GoalField({ label, value, onChange, editable, isDate = false }: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly editable: boolean;
  readonly isDate?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={isDate ? 'Goal date, year month day' : label}
        editable={editable}
        inputMode={isDate ? 'numeric' : 'decimal'}
        maxLength={isDate ? 10 : 22}
        onBlur={() => setFocused(false)}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        placeholder={isDate ? 'YYYY-MM-DD' : '0'}
        placeholderTextColor={light.textPlaceholder}
        style={[styles.input, focused && styles.focus]}
        value={value}
      />
    </View>
  );
}

function inputAmount(value: bigint): string {
  return formatAmount(amountFromBaseUnits(value, 6));
}

function dateEntry(value: string): string {
  const digits = value.replace(/\D/gu, '').slice(0, 8);
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join('-');
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  field: { gap: spacing.xs },
  label: { ...interfaceType.body, color: light.text },
  input: {
    ...interfaceType.figure, color: light.text, backgroundColor: light.fieldFill,
    minHeight: layout.minTouchTarget, borderWidth: 2, borderColor: light.outline,
    borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  focus: { borderColor: light.focus },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  control: { minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.body, color: light.link },
  error: { ...interfaceType.body, color: light.negative },
});
