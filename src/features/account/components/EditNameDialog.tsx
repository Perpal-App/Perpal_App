import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { ConfirmDialog, type DialogOrigin } from '@/components/ui/ConfirmDialog';
import { PROFILE_NAME_MAX_LENGTH, normalizeProfileName } from '@/storage/profileName';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const FIELD_HEIGHT = dp(56);

/**
 * Edit the name shown on Profile and Home: one field, Cancel and Save. Save is off while the field is empty
 * or unchanged; the name is trimmed and capped at `PROFILE_NAME_MAX_LENGTH`. The field starts filled with
 * the current name (empty for a new account) and takes the keyboard as the dialog opens.
 */
export function EditNameDialog({ current, onCancel, onSave, origin, visible }: {
  /** The name shown now, or null when the account has none yet. */
  readonly current: string | null;
  readonly onCancel: () => void;
  readonly onSave: (name: string) => void;
  readonly origin?: DialogOrigin | null;
  readonly visible: boolean;
}) {
  const [draft, setDraft] = useState(current ?? '');
  const [focused, setFocused] = useState(false);
  // Each opening starts from the name shown now, never from an abandoned edit.
  useEffect(() => {
    if (visible) setDraft(current ?? '');
  }, [current, visible]);
  const next = normalizeProfileName(draft);
  const disabled = next.length === 0 || next === (current ?? '');
  const save = () => {
    if (!disabled) onSave(next);
  };
  return (
    <ConfirmDialog
      actions="row"
      confirmDisabled={disabled}
      confirmLabel="Save"
      onCancel={onCancel}
      onConfirm={save}
      origin={origin ?? null}
      title="Edit name"
      visible={visible}
    >
      <View style={[styles.field, focused && styles.fieldFocused]}>
        <TextInput
          accessibilityLabel="Your name"
          autoCapitalize="words"
          autoComplete="name"
          autoCorrect={false}
          autoFocus
          maxFontSizeMultiplier={textCap(1.2)}
          maxLength={PROFILE_NAME_MAX_LENGTH}
          onBlur={() => setFocused(false)}
          onChangeText={setDraft}
          onFocus={() => setFocused(true)}
          onSubmitEditing={save}
          placeholder="Your name"
          placeholderTextColor={light.textPlaceholder}
          returnKeyType="done"
          selectTextOnFocus
          style={styles.input}
          textContentType="name"
          value={draft}
        />
      </View>
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  // The sign-in field's material: a grey well on the white card, its outline 3:1, violet while typing in it.
  field: {
    minHeight: FIELD_HEIGHT,
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: light.outline,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: light.fieldFill,
    paddingHorizontal: spacing.md,
  },
  fieldFocused: { borderWidth: 2, borderColor: light.focus, backgroundColor: light.sheet },
  // No line height on an input: Android sizes the caret from the font's own metrics.
  input: { ...typography.field, color: light.text, paddingVertical: spacing.xs },
});
