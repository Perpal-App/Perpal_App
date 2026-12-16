import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { LineIcon } from '@/assets/svg/line/LineIcon';
import { ARENA_CODE_ALPHABET, ARENA_CODE_LENGTH } from '@/integrations/perps-arena/protocol';
import { showAppToast } from '@/storage/appToast';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';

const BOX_HEIGHT = dp(52);
const BOX_MAX = dp(44);
const CARET = { width: dp(2), height: dp(22) } as const;
const PASTE_HEIGHT = dp(32);
const PASTE_SLOP = (layout.minTouchTarget - PASTE_HEIGHT) / 2;
const HALF = ARENA_CODE_LENGTH / 2;

/** Keeps only the characters a room code can hold, upper-cased, at most its length. */
export function cleanArenaCode(text: string): string {
  return [...text.toUpperCase()].filter((letter) => ARENA_CODE_ALPHABET.includes(letter)).join('').slice(0, ARENA_CODE_LENGTH);
}

/**
 * The room code as one box per character, in two groups of four the way the invite shows it, as a
 * one-time-code entry does. One real input sits over the boxes (invisible), so typing, deleting, the
 * keyboard's own paste and the screen reader all work on the whole code; the boxes only draw it. The box
 * being filled shows the focus ring and a caret. White boxes on the field's grey, 8 corners (16 in from the
 * field's 24).
 */
export function CodeBoxes({ editable, onChange, onSubmit, value }: {
  readonly editable: boolean;
  readonly onChange: (code: string) => void;
  readonly onSubmit: () => void;
  readonly value: string;
}) {
  const input = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, ARENA_CODE_LENGTH - 1);
  const box = (index: number) => {
    const letter = value[index];
    const current = focused && index === active && value.length < ARENA_CODE_LENGTH;
    return (
      <View key={index} style={[styles.box, current && styles.boxActive]}>
        {letter !== undefined ? (
          <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.letter}>{letter}</Text>
        ) : current ? <View style={styles.caret} /> : null}
      </View>
    );
  };
  return (
    <Pressable accessible={false} disabled={!editable} onPress={() => input.current?.focus()} style={styles.row}>
      <View style={styles.group}>{Array.from({ length: HALF }, (_, index) => box(index))}</View>
      <View style={styles.group}>{Array.from({ length: HALF }, (_, index) => box(HALF + index))}</View>
      <TextInput
        accessibilityLabel="Room code"
        accessibilityValue={{ text: value.split('').join(' ') }}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        autoFocus
        caretHidden
        contextMenuHidden={false}
        editable={editable}
        keyboardType="visible-password"
        maxLength={ARENA_CODE_LENGTH + 8}
        onBlur={() => setFocused(false)}
        onChangeText={(next) => onChange(cleanArenaCode(next))}
        onFocus={() => setFocused(true)}
        onSubmitEditing={onSubmit}
        ref={input}
        returnKeyType="go"
        selectionColor="transparent"
        spellCheck={false}
        style={styles.input}
        value={value}
      />
    </Pressable>
  );
}

/**
 * A room code to read out or share, in the same boxes as the entry (two groups of four), not editable. One
 * accessible label spells the code out letter by letter.
 */
export function CodeDisplay({ code }: { readonly code: string }) {
  const box = (index: number) => (
    <View key={index} style={styles.box}>
      <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.letter}>{code[index] ?? ''}</Text>
    </View>
  );
  return (
    <View accessibilityLabel={`Room code ${code.split('').join(' ')}`} accessible style={styles.row}>
      <View style={styles.group}>{Array.from({ length: HALF }, (_, index) => box(index))}</View>
      <View style={styles.group}>{Array.from({ length: HALF }, (_, index) => box(HALF + index))}</View>
    </View>
  );
}

/**
 * Paste for the code: a white pill with the line paste mark beside its label, on the field's label line.
 * Takes the first room code it can read from the clipboard (spaces and dashes are ignored).
 */
export function PasteKey({ disabled, onPaste }: { readonly disabled: boolean; readonly onPaste: (code: string) => void }) {
  const paste = async () => {
    try {
      const code = cleanArenaCode((await Clipboard.getStringAsync()).replace(/[\s-]+/gu, ''));
      if (code.length < ARENA_CODE_LENGTH) {
        showAppToast({ outcome: 'info', message: 'No room code to paste.' });
        return;
      }
      onPaste(code);
    } catch {
      showAppToast({ outcome: 'error', message: 'Couldn’t paste.' });
    }
  };
  return (
    <Pressable
      accessibilityHint="Pastes a room code from the clipboard"
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={PASTE_SLOP}
      onPress={() => void paste()}
      style={({ pressed }) => [styles.paste, pressed && styles.pastePressed, disabled && styles.dimmed]}
    >
      <LineIcon color={colors.textPrimary} name="paste" size={dp(18)} />
      <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.pasteLabel}>Paste</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: spacing.sm },
  group: { flex: 1, flexDirection: 'row', justifyContent: 'center', gap: dp(6) },
  box: {
    flex: 1, maxWidth: BOX_MAX, height: BOX_HEIGHT, alignItems: 'center', justifyContent: 'center',
    borderRadius: radii.xs * 2, borderCurve: 'continuous', borderWidth: dp(2), borderColor: light.sheet,
    backgroundColor: light.sheet,
  },
  // The focus ring (violet9, 5.3:1 on white) on the box being filled.
  boxActive: { borderColor: light.focus },
  letter: { ...interfaceType.amountField, color: light.text },
  caret: { ...CARET, borderRadius: CARET.width / 2, backgroundColor: light.caret },
  // Over the boxes and invisible, so a tap anywhere focuses it and long-press paste still works.
  input: { ...StyleSheet.absoluteFill, opacity: 0.02, color: 'transparent' },
  paste: {
    height: PASTE_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.sm,
    borderRadius: radii.pill, backgroundColor: light.sheet,
  },
  // The violet state layer over white (12%), its label still the neutral ink at 16.9:1.
  pastePressed: { backgroundColor: light.chipPressedFill },
  dimmed: { opacity: 0.4 },
  pasteLabel: { ...typography.label, color: colors.textPrimary },
});
