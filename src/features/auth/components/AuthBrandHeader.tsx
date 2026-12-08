import { StyleSheet, Text, View } from 'react-native';
import { PerpalWordmark } from '@/components/brand/PerpalWordmark';
import { light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

// One logical size on every phone, matching the character above it.
const WORDMARK_WIDTH = dp(168);

// Kept short on purpose: at the default text size it fits on one line on a 320-point window with
// the compact gutter. At larger text sizes it wraps rather than shrinking. Title case is brand
// voice chosen by the product owner, with the conjunction left lowercase.
const TAGLINE = 'Spend, Save, Invest and Trade.';

/** The Perpal wordmark with a one-line tagline, under the sign-in character. */
export function AuthBrandHeader() {
  return (
    <View style={styles.container}>
      <View accessibilityLabel="Perpal" accessibilityRole="header" accessible>
        <PerpalWordmark width={WORDMARK_WIDTH} />
      </View>
      <Text style={styles.tagline}>{TAGLINE}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  tagline: {
    ...typography.bodyCompact,
    color: light.textSecondary,
    textAlign: 'center',
  },
});
