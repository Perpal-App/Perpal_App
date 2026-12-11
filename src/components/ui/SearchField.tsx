import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { RollingHint, type Hint } from '@/components/ui/RollingHint';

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
import { dp, sp } from '@/theme/density';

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
  hints,
  onChangeText,
  prominent = false,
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
  /** Turning suggestions shown in place of the placeholder while the field is empty (`RollingHint`). */
  readonly hints?: readonly Hint[];
  readonly onChangeText: (value: string) => void;
  readonly placeholder: string;
  /**
   * The app-wide search (Home's launcher and the Search screen): 48 tall, no hairline (the white pill holds
   * on the grey page by itself), a larger mark and the query in Poppins Medium 15.
   */
  readonly prominent?: boolean;
  readonly value: string;
}) {
  const [focused, setFocused] = useState(false);
  return (    <View style={[styles.band, prominent && styles.prominent, focused && styles.focused, compact && styles.compactGutter, flush && styles.flush]}>
      <SearchGlyph size={prominent ? 18 : 16} />
      <View style={styles.inputSlot}>
      {value.length === 0 && hints !== undefined && hints.length > 0 ? (
        <View pointerEvents="none" style={styles.hintLayer}>
          <RollingHint hints={hints} style={[styles.inputProminent, styles.hintText]} />
        </View>
      ) : null}
      <TextInput
        accessibilityLabel={placeholder}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        autoFocus={autoFocus}
        onBlur={() => setFocused(false)}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        placeholder={hints === undefined || hints.length === 0 ? placeholder : undefined}
        placeholderTextColor={colors.textSecondary}
        returnKeyType="search"
        cursorColor={light.caret}
        selectionColor={light.selection}
        // No lineHeight on an input: Android derives the caret box from the
        // font's own metrics and a forced line clips the typed text.
        style={[styles.input, face === 'interface' && styles.inputInterface, prominent && styles.inputProminent]}
        value={value}
      />
      </View>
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

/**
 * Home's way into search: the prominent field's look, as a button. With `hints`, its placeholder turns
 * through them on their own (`RollingHint`); without, it reads `Search perps, tokens, news`.
 */
export function SearchLauncher({ hints, onPress }: { readonly hints?: readonly Hint[]; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityHint="Find perps, tokens, news and events"
      accessibilityLabel="Search"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.band, styles.prominent, styles.flush, pressed && styles.pressed]}
    >
      <SearchGlyph size={dp(18)} />
      {hints === undefined || hints.length === 0 ? (
        <Text style={[styles.inputProminent, styles.launchLabel]}>Search perps, tokens, news</Text>
      ) : (
        <RollingHint hints={hints} style={[styles.inputProminent, styles.hintText]} />
      )}
    </Pressable>
  );
}
function SearchGlyph({ size = 16 }: { readonly size?: number }) {
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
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
    <Svg height={dp(14)} viewBox="0 0 24 24" width={dp(14)}>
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
  // A turning hint's words: the placeholder's ink, never shrunk (the hint row clips them instead).
  hintText: { color: colors.textSecondary },
  // The input and, while it is empty, the turning hints laid over it on its own line.
  inputSlot: { flex: 1, minWidth: 0, justifyContent: 'center' },
  hintLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flexDirection: 'row', alignItems: 'center' },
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
  // 48 tall, 12 between the mark and the words, no hairline: white on the grey page reads by itself.
  prominent: { minHeight: dp(48), gap: spacing.sm, borderColor: light.sheet },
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
  // Poppins Medium 15, without a forced line for the same reason as above.
  // No Android font padding and the line centred, so the words sit on the mark's centre line.
  inputProminent: { fontFamily: fonts.medium, fontSize: sp(15), lineHeight: undefined, includeFontPadding: false, textAlignVertical: 'center' },
  // The interface face's body role, without its leading for the same reason as above.
  inputInterface: { ...interfaceType.body, lineHeight: undefined },
  clear: { alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.72 },
});
