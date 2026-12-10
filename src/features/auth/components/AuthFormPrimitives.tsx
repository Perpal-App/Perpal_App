import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { layout, light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const PRIVY_BRAND_URL =
  'https://privy.io/?utm_source=module&utm_medium=module&utm_campaign=registration_module';

const LEGAL_DOCUMENTS = [
  { label: 'Terms of Use', url: 'https://www.perpal.xyz/legal/terms-of-use.pdf' },
  { label: 'Privacy Policy', url: 'https://www.perpal.xyz/legal/privacy-policy.pdf' },
] as const;

export function AuthLegalLinks({ onOpenError }: { readonly onOpenError: () => void }) {
  return (
    <View style={styles.legalLinks}>
      {LEGAL_DOCUMENTS.map(({ label, url }) => (
        <Pressable
          accessibilityHint="Opens a PDF in your browser"
          accessibilityRole="link"
          key={url}
          onPress={() => void Linking.openURL(url).catch(onOpenError)}
          style={styles.legalLink}
        >
          <Text style={[styles.footerText, styles.legalLabel]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Privy's compact attribution footer, retained in every inline auth state. */
export function PrivyFooter() {
  return (
    <Pressable
      accessibilityLabel="Protected by Privy"
      accessibilityRole="link"
      onPress={() => void Linking.openURL(PRIVY_BRAND_URL)}
      style={styles.footer}
    >
      <Text style={styles.footerText}>Protected by</Text>
      <View style={styles.privyMark}>
        <View style={styles.privyDot} />
        <View style={styles.privyBase} />
      </View>
      <Text style={styles.privyText}>privy</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: spacing.md,
  },
  legalLink: {
    minHeight: layout.minTouchTarget,
    minWidth: layout.minTouchTarget,
    maxWidth: '100%',
    justifyContent: 'center',
  },
  legalLabel: { textAlign: 'center', textDecorationLine: 'underline' },
  footer: {
    minHeight: dp(24),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs,
  },
  footerText: {
    ...typography.caption,
    color: light.textSecondary,
  },
  privyMark: {
    width: dp(14),
    height: dp(16),
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  privyDot: {
    position: 'absolute',
    top: 0,
    width: dp(11),
    height: dp(11),
    borderRadius: dp(6),
    backgroundColor: light.textSecondary,
  },
  privyBase: {
    width: dp(14),
    height: dp(3),
    borderRadius: dp(2),
    backgroundColor: light.textSecondary,
  },
  privyText: {
    ...typography.action,
    color: light.textSecondary,
  },
});
