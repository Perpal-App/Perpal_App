import { StyleSheet, Text, View } from 'react-native';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { AuthProviderButton } from '@/features/auth/components/AuthProviderButton';
import { mobileWalletSupported } from '@/integrations/mwa/mobileWallet';
import type { SocialAuthProvider } from '@/integrations/privy/usePrivyAuth';
import { light, spacing, typography } from '@/theme/tokens';

type AuthMethodsFormProps = {
  walletDisabled: boolean;
  socialDisabled: boolean;
  pending: 'wallet' | SocialAuthProvider | null;
  onConnectWallet: () => void;
  onSocialLogin: (provider: SocialAuthProvider) => void;
};

export function AuthMethodsForm({
  walletDisabled,
  socialDisabled,
  pending,
  onConnectWallet,
  onSocialLogin,
}: AuthMethodsFormProps) {
  return (
    <View accessibilityLabel="Login or sign up options" style={styles.form}>
      {mobileWalletSupported ? (
        <>
          <ChunkyButton
            disabled={walletDisabled}
            label="Connect wallet"
            loading={pending === 'wallet'}
            onPress={onConnectWallet}
          />
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.divider}>
            <View style={styles.rule} />
            <Text style={styles.dividerLabel}>or</Text>
            <View style={styles.rule} />
          </View>
        </>
      ) : null}
      <View style={styles.socialRow}>
        <AuthProviderButton
          disabled={socialDisabled}
          loading={pending === 'google'}
          onPress={() => onSocialLogin('google')}
          provider="google"
        />
        <AuthProviderButton
          disabled={socialDisabled}
          loading={pending === 'twitter'}
          onPress={() => onSocialLogin('twitter')}
          provider="twitter"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    alignSelf: 'stretch',
    gap: spacing.sm,
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.xxs,
  },
  rule: {
    flex: 1,
    height: StyleSheet.hairlineWidth * 2,
    backgroundColor: light.separator,
  },
  dividerLabel: {
    ...typography.separatorLabel,
    color: light.textSecondary,
  },
  socialRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
});
