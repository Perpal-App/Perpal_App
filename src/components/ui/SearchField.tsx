import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';

import {
  colors,
  fonts,
  interfaceType,
  light,
  layout,
  radii,
  spacing,
  typography,
} from '@/theme/tokens';

/**
 * Search input as a white pill on the page with a hairline edge, so it reads as a field rather than
 * a faint band (the card surface on the page was 1.09:1 and vanished). Focused, the edge turns brand
 * violet. Inset to the screen gutter so its edges line up with the heading above and the list below.
 */
export function SearchField({
  autoCapitalize = 'characters',
  autoFocus = false,
  compact = false,
  face = 'brand',
  flush = false,
  onChangeText,
  placeholder,
  value,
}: {
  /** Tickers by default (the markets list); `none` where the query is ordinary words (history). */
  readonly autoCapitalize?: 'characters' | 'none';
  readonly autoFocus?: boolean;
  readonly compact?: boolean;
  /**
   * The face the query is typed in. `brand`, the default, sets it in Poppins with the markets list it
   * filters; `interface` in the system face, for a screen set entirely in that one — the portfolio.
   */
  readonly face?: 'brand' | 'interface';
  /**
   * Drop the field's own gutter and bottom margin.
   *
   * The default assumes the markets screen, where the list content carries no horizontal padding and
   * this field's margin is what creates the gutter. Set it inside a column that is already padded —
   * the portfolio screen — or the two insets add up and the field sits visibly narrower than
   * everything around it.
   */
  readonly flush?: boolean;
  readonly onChangeText: (value: string) => void;
  readonly placeholder: string;
  readonly value: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.band, focused && styles.focused, compact && styles.compactGutter, flush && styles.flush]}>
      <SearchGlyph />
      <TextInput
        accessibilityLabel={placeholder}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        autoFocus={autoFocus}
        onBlur={() => setFocused(false)}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        returnKeyType="search"
        cursorColor={light.caret}
        selectionColor={light.selection}
        // No lineHeight on an input: Android derives the caret box from the
        // font's own metrics and a forced line clips the typed text.
        style={[styles.input, face === 'interface' && styles.inputInterface]}
        value={value}
      />
      {value.length === 0 ? null : (
        <Pressable
          accessibilityLabel="Clear search"
          accessibilityRole="button"
          hitSlop={12}
          onPress={() => onChangeText('')}
          style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
        >
          <ClearGlyph />
        </Pressable>
      )}
    </View>
  );
}

export function SearchLauncher({ onPress }: { readonly onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.band, styles.flush]}>
      <SearchGlyph />
      <Text style={[interfaceType.body, styles.launchLabel]}>Search Perpal</Text>
    </Pressable>
  );
}

function SearchGlyph() {
  return (
    <Svg height={16} viewBox="0 0 24 24" width={16}>
      <Circle
        cx="10.5"
        cy="10.5"
        fill="none"
        r="6.5"
        stroke={colors.textSecondary}
        strokeWidth={2}
      />
      <Line
        stroke={colors.textSecondary}
        strokeLinecap="round"
        strokeWidth={2}
        x1="15.5"
        x2="20"
        y1="15.5"
        y2="20"
      />
    </Svg>
  );
}

function ClearGlyph() {
  return (
    <Svg height={14} viewBox="0 0 24 24" width={14}>
      <Line
        stroke={colors.textSecondary}
        strokeLinecap="round"
        strokeWidth={2}
        x1="6"
        x2="18"
        y1="6"
        y2="18"
      />
      <Line
        stroke={colors.textSecondary}
        strokeLinecap="round"
        strokeWidth={2}
        x1="18"
        x2="6"
        y1="6"
        y2="18"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  launchLabel: { color: colors.textSecondary, flexShrink: 1 },
  // A box with rounded corners, inset to the same line as the column header card
  // below it and separated from it, so the two read as two controls rather than as
  // one shape cut in half.
  band: {
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: light.sheet,
  },
  // The focus ring (perpal-color-design): the brand violet, 4.99:1 against the page.
  focused: { borderColor: light.focus },
  compactGutter: { marginHorizontal: layout.screenPaddingCompact },
  // Last in the style array, so it wins over either gutter above.
  flush: { marginHorizontal: 0, marginBottom: 0 },
  input: {
    ...typography.bodyCompact,
    // The token's lineHeight is dropped deliberately; see the note on the input.
    lineHeight: undefined,
    fontFamily: fonts.regular,
    flex: 1,
    minWidth: 0,
    minHeight: layout.minTouchTarget - spacing.xs,
    color: colors.textPrimary,
  },
  // The interface face's body role, without its leading for the same reason as above.
  inputInterface: { ...interfaceType.body, lineHeight: undefined },
  clear: { alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.72 },
});
