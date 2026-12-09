import { Linking, Pressable, StyleSheet, Text } from 'react-native';

import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import { showAppToast } from '@/storage/appToast';
import { colors, layout, typography } from '@/theme/tokens';

const SOURCES = {
  CoinGecko: COINGECKO_ATTRIBUTION_URL,
  GeckoTerminal: 'https://www.geckoterminal.com/',
};

export function CoinGeckoCredit({ provider = 'CoinGecko', label }: {
  readonly provider?: keyof typeof SOURCES;
  readonly label: string;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        void Linking.openURL(SOURCES[provider]).catch(() => {
          showAppToast({ outcome: 'error', message: `Couldn’t open ${provider}.` });
        });
      }}
      style={styles.link}
    >
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    alignSelf: 'flex-start',
    minHeight: layout.minTouchTarget,
    minWidth: layout.minTouchTarget,
    maxWidth: '100%',
    justifyContent: 'center',
  },
  label: { ...typography.caption, color: colors.textSecondary, textDecorationLine: 'underline' },
});
