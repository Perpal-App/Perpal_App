import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CardChip } from '@/features/portfolio/components/cardForm/CardChip';
import { CardField, FIELD_FOOT_HEIGHT } from '@/features/portfolio/components/cardForm/CardField';
import { showAppToast } from '@/storage/appToast';
import { colors, light, spacing, typography } from '@/theme/tokens';

/**
 * A destination address, on one line that never changes height.
 *
 * While typing, the input scrolls along its one line. Otherwise a filled address is shown with its
 * middle elided ("CG-Yye…2Ue5"), keeping the start and end that identify it, the way wallets show
 * addresses. The full address is never lost: the input holds it, screen readers read it, and the
 * review shows it in full to check before signing. Paste fills it; Clear empties it.
 */
export function AddressField({
  editable,
  label,
  onChange,
  placeholder,
  value,
}: {
  readonly editable: boolean;
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly value: string;
}) {
  const input = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const preview = !focused && value.length > 0;

  const paste = async () => {
    try {
      const text = (await Clipboard.getStringAsync()).replace(/\s+/gu, '');
      if (text.length === 0) {
        showAppToast({ outcome: 'info', message: 'Nothing to paste.' });
        return;
      }
      onChange(text);
    } catch {
      showAppToast({ outcome: 'error', message: 'Couldn’t paste.' });
    }
  };

  return (
    <CardField label={label}>
      <View style={styles.row}>
        <Pressable
          accessible={false}
          disabled={!editable}
          onPress={() => input.current?.focus()}
          style={styles.valueBox}
        >
          <TextInput
            accessibilityLabel={value.length > 0 ? `${label}, ${value}` : label}
            autoCapitalize="none"
            autoCorrect={false}
            editable={editable}
            onBlur={() => setFocused(false)}
            onChangeText={(next) => onChange(next.replace(/\s+/gu, ''))}
            onFocus={() => setFocused(true)}
            placeholder={placeholder}
            placeholderTextColor={colors.textMuted}
            ref={input}
            cursorColor={light.caret}
            selectionColor={light.selection}
            selectionHandleColor={light.caret}
            spellCheck={false}
            style={[styles.text, preview && styles.hidden]}
            value={value}
          />
          {preview ? (
            <Text
              ellipsizeMode="middle"
              importantForAccessibility="no"
              numberOfLines={1}
              pointerEvents="none"
              style={[styles.text, styles.preview]}
            >
              {value}
            </Text>
          ) : null}
        </Pressable>
        <CardChip
          disabled={!editable}
          label={value.length > 0 ? 'Clear' : 'Paste'}
          onPress={() => (value.length > 0 ? onChange('') : void paste())}
        />
      </View>
    </CardField>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: FIELD_FOOT_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  valueBox: { flex: 1, minWidth: 0, justifyContent: 'center' },
  // The interface face, like every other value in the card: 13.51:1 on the field.
  text: {
    ...typography.bodyCompact,
    padding: 0,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  hidden: { opacity: 0 },
  preview: { position: 'absolute', left: 0, right: 0 },
});
