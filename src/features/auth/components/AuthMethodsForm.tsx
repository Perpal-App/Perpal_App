import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { AuthMailIcon } from '@/features/auth/components/AuthMailIcon';
import { AuthProviderButton } from '@/features/auth/components/AuthProviderButton';
import type { SocialAuthProvider } from '@/integrations/privy/usePrivyAuth';
import { light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

type AuthMethodsFormProps = {
  email: string;
  emailError: boolean;
  isBusy: boolean;
  pending: 'send-email' | 'verify-email' | 'wallet' | SocialAuthProvider | null;
  onConnectWallet: () => void;
  onChangeEmail: (value: string) => void;
  onSendCode: () => void;
  onSocialLogin: (provider: SocialAuthProvider) => void;
  walletSelected: boolean;
};

export function AuthMethodsForm({
  email,
  emailError,
  isBusy,
  pending,
  onConnectWallet,
  onChangeEmail,
  onSendCode,
  onSocialLogin,
  walletSelected,
}: AuthMethodsFormProps) {
  return (
    <View accessibilityLabel="Login or sign up options" style={styles.form}>
      {walletSelected ? (
        <ChunkyButton
          disabled={isBusy}
          label="Connect wallet"
          loading={pending === 'wallet'}
          onPress={onConnectWallet}
        />
      ) : (
        <EmailFields
          email={email}
          emailError={emailError}
          isBusy={isBusy}
          onChangeEmail={onChangeEmail}
          onSendCode={onSendCode}
          pending={pending}
        />
      )}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.divider}>
        <View style={styles.rule} />
        <Text style={styles.dividerLabel}>or</Text>
        <View style={styles.rule} />
      </View>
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

function EmailFields({
  email,
  emailError,
  isBusy,
  onChangeEmail,
  onSendCode,
  pending,
}: Pick<AuthMethodsFormProps, 'email' | 'emailError' | 'isBusy' | 'onChangeEmail' | 'onSendCode' | 'pending'>) {
  const [focused, setFocused] = useState(false);
  return (
    <>
      <View
        style={[
          styles.inputShell,
          focused && styles.focusedInput,
          emailError && styles.errorInput,
        ]}
      >
        <AuthMailIcon color={focused ? light.focus : light.textPlaceholder} />
        <TextInput
          accessibilityLabel="Email address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          editable={!isBusy}
          keyboardType="email-address"
          onBlur={() => setFocused(false)}
          onChangeText={onChangeEmail}
          onFocus={() => setFocused(true)}
          onSubmitEditing={onSendCode}
          placeholder="Email address"
          placeholderTextColor={light.textPlaceholder}
          returnKeyType="send"
          style={styles.input}
          textContentType="emailAddress"
          value={email}
        />
      </View>
      <ChunkyButton
        disabled={isBusy}
        label="Continue with email"
        loading={pending === 'send-email'}
        onPress={onSendCode}
      />
    </>
  );
}

const styles = StyleSheet.create({
  form: {
    alignSelf: 'stretch',
    gap: spacing.sm,
  },
  inputShell: {
    minHeight: dp(56),
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1.5,
    borderColor: light.outline,
    borderRadius: radii.md,
    backgroundColor: light.fieldFill,
    paddingHorizontal: spacing.md,
  },
  focusedInput: {
    borderWidth: 2,
    borderColor: light.focus,
    backgroundColor: light.sheet,
  },
  errorInput: {
    borderColor: light.negative,
  },
  input: {
    flex: 1,
    color: light.text,
    ...typography.field,
    // No lineHeight on an input: Android derives the caret box from the font's
    // own metrics, and forcing a shorter line clips the typed text.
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
  // Side by side while both fit; stacks on a narrow window or at large text sizes.
  socialRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
});
