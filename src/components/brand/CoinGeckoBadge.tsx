import { Linking, StyleSheet, Text } from 'react-native';
import { PressableScale } from '@/components/ui/PressableScale';
import { showAppToast } from '@/storage/appToast';
import { colors, radii, spacing, typography } from '@/theme/tokens';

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
    backgroundColor: colors.surface,
  },
  text: { ...typography.caption },
  label: { color: colors.textSecondary },
  brand: { fontFamily: typography.buttonCompact.fontFamily, color: colors.positive },
});
