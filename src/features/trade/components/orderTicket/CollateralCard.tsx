import { Pressable, StyleSheet, Text, View } from 'react-native';

import { UsdcMark } from '@/assets/svg/UsdcMark';
import { FitText } from '@/components/ui/FitText';
import { entryText } from '@/features/trade/components/orderTicket/keypadEntry';
import { KeypadAmount } from '@/features/trade/components/orderTicket/KeypadAmount';
import { TicketPanel } from '@/features/trade/components/orderTicket/TicketPanel';
import { colors, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const TOKEN_MARK = dp(24);

/**
 * How much of the reader's money this order commits: the ticket's headline figure, in the swap card's
 * field. Two lines: what it is beside what there is to commit, then the figure beside the token it is
 * paid in, as a white pill.
 *
 * Display-only — the keypad under it is the input, so nothing ever covers it and the card never moves.
 * The balance preview is truncated to cents. Max enters the available balance at token precision.
 * The balance turns to the loss colour when the entry is
 * over it, beside the action's own label, which says so in words.
 */
export function CollateralCard({
  available,
  entry,
  label,
  onPress,
  over,
  rejectSignal,
}: {
  /** Formatted to the cent, e.g. `$2,534.41`, or `--` while a balance it depends on is still loading. */
  readonly available: string;
  readonly entry: string;
  readonly label: string;
  /**
   * Makes the whole card a way back to the amount, for while an option has the keypad. Always wrapped, and
   * only enabled when given, so the card is never remounted — and its figure never replayed — as options
   * open and close around it.
   */
  readonly onPress?: (() => void) | undefined;
  /** The entry is more than is available. */
  readonly over: boolean;
  readonly rejectSignal: number;
}) {
  const amount = entry.length === 0 ? '0' : entryText(entry);
  const pressable = onPress !== undefined;

  return (
    <Pressable
      accessibilityHint={pressable ? 'Returns the keypad to this amount' : undefined}
      accessibilityLabel={pressable ? `Edit ${label.toLowerCase()}, $${amount}` : undefined}
      accessibilityRole={pressable ? 'button' : undefined}
      accessible={pressable}
      disabled={!pressable}
      onPress={onPress}
    >
      <TicketPanel style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.label}>{label}</Text>
          <FitText
            accessibilityLabel={`Available ${available}`}
            containerStyle={styles.availableBox}
            maxFontSizeMultiplier={textCap(1.15)}
            minScale={0.8}
            style={[styles.available, over && styles.over]}
          >
            {`Available ${available}`}
          </FitText>
        </View>
        <View style={styles.amountRow}>
          <KeypadAmount
            accessibilityLabel={`${label} amount, ${entry.length === 0 ? 'none entered' : `$${amount}`}`}
            entry={entry}
            rejectSignal={rejectSignal}
            size="hero"
          />
          {/* Decorative: the amount is spoken in dollars, which is what USDC is. */}
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.token}>
            <UsdcMark size={TOKEN_MARK} />
            <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.tokenLabel}>USDC</Text>
          </View>
        </View>
      </TicketPanel>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xxs, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  head: { minHeight: dp(20), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // 6.26:1 on the field.
  label: { ...typography.label, color: colors.textSecondary },
  // The balance takes what the label leaves, and scales a little rather than being cut.
  availableBox: { flexShrink: 1, alignSelf: 'center' },
  available: { ...interfaceType.figureCaption, textAlign: 'right', color: colors.textSecondary },
  over: { color: colors.negative },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // The swap card's token pill: white, round, the mark and the ticker.
  token: {
    minHeight: dp(40),
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: spacing.xs,
    paddingLeft: spacing.xs,
    paddingRight: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  tokenLabel: { ...typography.chipLabel, color: colors.textPrimary },
});
