import { StyleSheet, Text, View } from 'react-native';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { AuthProviderButton } from '@/features/auth/components/AuthProviderButton';
import { mobileWalletSupported } from '@/integrations/mwa/mobileWallet';
import type { SocialAuthProvider } from '@/integrations/privy/usePrivyAuth';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const WALLET_ICON = dp(30);

type AuthMethodsFormProps = {
  isBusy: boolean;
  pending: 'wallet' | SocialAuthProvider | null;
  onConnectWallet: () => void;
  onSocialLogin: (provider: SocialAuthProvider) => void;
};

export function AuthMethodsForm({
  isBusy,
  pending,
  onConnectWallet,
  onSocialLogin,
}: AuthMethodsFormProps) {
  return (
    <View accessibilityLabel="Login or sign up options" style={styles.form}>
      {mobileWalletSupported ? (
        <>
          <View style={styles.walletTile}>
            <Icon3D name="wallet" size={WALLET_ICON} />
            <Text style={styles.walletText}>Opens your Solana wallet app</Text>
          </View>
          <ChunkyButton
            disabled={isBusy}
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
          disabled={isBusy}
          loading={pending === 'google'}
          onPress={() => onSocialLogin('google')}
          provider="google"
        />
        <AuthProviderButton
          disabled={isBusy}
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
  walletTile: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: colors.backgroundTinted,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  walletText: {
    ...typography.bodyCompact,
    flexShrink: 1,
    color: light.text,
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
