import { Linking, StyleSheet, Text } from 'react-native';
import { PressableScale } from '@/components/ui/PressableScale';
import { showAppToast } from '@/storage/appToast';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/**
 * The data credit for prices and history from CoinGecko: a small pill in CoinGecko's green, light
 * enough to sit inside a pale panel (their gecko green at 18% over white). Tapping opens CoinGecko's API page.
 */
export function CoinGeckoBadge({ url }: { readonly url: string }) {
  return (
    <PressableScale
      accessibilityHint="Opens CoinGecko"
      accessibilityLabel="Market data by CoinGecko"
      accessibilityRole="link"
      hitSlop={spacing.sm}
      onPress={() => {
        void Linking.openURL(url).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open CoinGecko.' }));
      }}
      style={styles.badge}
    >
      <Text style={styles.text}>
        <Text style={styles.label}>Market data by </Text>
        <Text style={styles.brand}>CoinGecko</Text>
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexShrink: 1,
    paddingVertical: spacing.xxs,
    paddingHorizontal: spacing.sm - 2,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: light.coingecko.fill,
  },
  text: { ...typography.caption },
  // 6.95:1 on the badge.
  label: { color: colors.textSecondary },
  // 4.60:1 on the badge, semibold.
  brand: { fontFamily: typography.buttonCompact.fontFamily, color: light.coingecko.ink },
});
