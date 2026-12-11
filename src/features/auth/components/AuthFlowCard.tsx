import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AuthLegalLinks, PrivyFooter } from '@/features/auth/components/AuthFormPrimitives';
import { AuthMethodsForm } from '@/features/auth/components/AuthMethodsForm';
import { mobileWalletSupported } from '@/integrations/mwa/mobileWallet';
import { usePrivyInitRetry } from '@/integrations/privy/privyInitRetry';
import {
  usePrivyAuth,
  type PrivyAuthErrorKind,
  type SocialAuthProvider,
} from '@/integrations/privy/usePrivyAuth';
import { useMobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
import { light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const MESSAGE_DISMISS_MS = 5000;

/**
 * One phrasing for a failed social login, wherever it surfaces from.
 *
 * There are three: the promise rejecting, the promise resolving without a session, and the SDK
 * reporting through `oauthState`. They described the same failure differently before, and two of them
 * did not describe it at all.
 */
function socialFailureMessage(
  kind: PrivyAuthErrorKind,
  provider: SocialAuthProvider,
): string {
  if (kind === 'configuration') return 'Social sign-in is off.';
  if (kind === 'network') return 'Check your connection.';
  if (kind === 'rate-limited') {
    return 'Too many tries. Wait a moment.';
  }
  return `${provider === 'twitter' ? 'X' : 'Google'} sign-in failed. Retry.`;
}

type AuthFlowCardProps = {
  /**
   * The current error, or null. The form never draws it: the screen hands it to the character, so
   * an error never moves the form.
   */
  onMessageChange: (message: string | null) => void;
};

export function AuthFlowCard({ onMessageChange }: AuthFlowCardProps) {
  const auth = usePrivyAuth();
  const mobile = useMobileWalletSession();
  const { retry: retrySocialInit } = usePrivyInitRetry();
  const actionInFlight = useRef(false);
  const [pending, setPending] = useState<'wallet' | SocialAuthProvider | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    onMessageChange(message);
  }, [message, onMessageChange]);
  // Nothing outlives the form: clear the character's message when it unmounts.
  useEffect(() => () => onMessageChange(null), [onMessageChange]);
  // Which provider the pending attempt belongs to. `pending` is cleared in `finally`, before the SDK
  // has necessarily settled its own state, so the error effect cannot read the provider from it.
  const [lastSocialProvider, setLastSocialProvider] =
    useState<SocialAuthProvider>('google');
  const oauthState = auth.oauthState;
  const canOpenWalletSignIn = mobileWalletSupported && mobile.ready;
  // Once the unauthenticated flow has appeared, keep that exact subtree mounted
  // through Privy's transient readiness/user changes during an OAuth handoff.
  // The root guard performs the post-login route replacement once the session
  // becomes authoritative.
  const shouldPresentAuthFlow = (auth.isReady && !auth.isAuthenticated) || canOpenWalletSignIn;
  const [hasPresentedAuthFlow, setHasPresentedAuthFlow] = useState(
    shouldPresentAuthFlow,
  );

  if (shouldPresentAuthFlow && !hasPresentedAuthFlow) {
    setHasPresentedAuthFlow(true);
  }

  const keepAuthFlowMounted = hasPresentedAuthFlow || pending !== null;
  const activeMethod = pending ?? (mobile.connecting ? 'wallet' : null);
  const authInProgress = activeMethod !== null || oauthState.status === 'loading';
  const walletDisabled = !canOpenWalletSignIn || authInProgress;
  const socialDisabled = !mobile.ready || (!auth.isReady && auth.initializationError === null) || authInProgress;

  // Privy reports some OAuth failures by moving `oauthState` to `error` rather than by rejecting
  // `login()`. Nothing read that state, so those attempts ended with the sheet exactly as it was:
  // no banner, no log, nothing to act on. `isBusy` only ever consulted `status === 'loading'`.
  useEffect(() => {
    if (oauthState.status !== 'error') return;

    const kind = auth.getErrorKind(oauthState.error);
    if (kind === 'cancelled') return;

    setMessage(socialFailureMessage(kind, lastSocialProvider));
  }, [auth.getErrorKind, lastSocialProvider, oauthState]);

  useEffect(() => {
    if (!message) {
      return;
    }

    const timer = setTimeout(() => setMessage(null), MESSAGE_DISMISS_MS);

    return () => clearTimeout(timer);
  }, [message]);

  if (auth.initializationError && !keepAuthFlowMounted && !canOpenWalletSignIn) {
    return (
      <View accessibilityRole="alert" style={styles.centeredState}>
        <Text style={styles.title}>Sign in is unavailable</Text>
        <Text style={styles.body}>
          Authentication could not start on this device. Reopen the app and try
          again.
        </Text>
      </View>
    );
  }

  // Both remaining pre-form states hold the card's height and show nothing else.
  // The card already reads as part of the screen's entrance, and neither wait is
  // long enough to be worth announcing: a spinner that appears and disappears
  // inside a card is noise, not feedback.
  if (!auth.isReady && !keepAuthFlowMounted && !canOpenWalletSignIn) {
    return <View accessibilityLabel="Preparing secure sign in" style={styles.pending} />;
  }

  // A restored authenticated `/access` route can survive for one transition
  // frame while the root Stack remounts. Never expose auth UI or logout here.
  if (auth.isAuthenticated && !keepAuthFlowMounted) {
    return <View style={styles.pending} />;
  }

  const handleSocialLogin = async (provider: SocialAuthProvider) => {
    if (socialDisabled || actionInFlight.current) return;
    if (auth.initializationError !== null) {
      retrySocialInit();
      return;
    }
    actionInFlight.current = true;
    setPending(provider);
    setLastSocialProvider(provider);
    setMessage(null);

    try {
      // The result was discarded here. `login()` resolves `User | undefined`, and it resolves
      // `undefined` whenever the flow ends without a session but without throwing — an abandoned
      // browser tab, or a redirect that never made it back to the app. Dropping it meant the most
      // common social-login failure produced no banner and no log at all, which is indistinguishable
      // from the button not working. Cancellation still throws, and is filtered in the catch.
      const authenticated = await auth.loginWithSocial({ provider });

      if (!authenticated) {
        setMessage(socialFailureMessage('unknown', provider));
      }
    } catch (error) {
      const kind = auth.getErrorKind(error);

      if (kind !== 'cancelled') {
        setMessage(socialFailureMessage(kind, provider));
      }
    } finally {
      actionInFlight.current = false;
      setPending(null);
    }
  };

  const handleConnectWallet = async () => {
    if (walletDisabled || actionInFlight.current) return;
    actionInFlight.current = true;
    setPending('wallet');
    setMessage(null);
    try {
      await mobile.connect();
    } catch (cause) {
      const code = cause instanceof Error && 'code' in cause ? cause.code : null;
      if (code === 'ERROR_WALLET_NOT_FOUND') setMessage('Install a Solana wallet.');
      else if (code !== 'wallet_cancelled' && code !== 'ERROR_ASSOCIATION_CANCELLED' && code !== -1 && code !== -3) {
        setMessage('Wallet didn’t connect. Retry.');
      }
    } finally {
      actionInFlight.current = false;
      setPending(null);
    }
  };

  return (
    <View style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>Get Started</Text>
      <AuthMethodsForm
        walletDisabled={walletDisabled}
        socialDisabled={socialDisabled}
        onConnectWallet={() => void handleConnectWallet()}
        onSocialLogin={(provider) => void handleSocialLogin(provider)}
        pending={activeMethod}
      />
      <View>
        <AuthLegalLinks onOpenError={() => setMessage('Couldn’t open the PDF.')} />
        <PrivyFooter />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing.xl,
  },
  // Keeps the card at its full height while the form is unavailable, so it does not
  // collapse and then snap open once Privy is ready.
  pending: { flex: 1 },
  centeredState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  title: {
    ...typography.welcome,
    color: light.text,
    textAlign: 'left',
  },
  body: {
    ...typography.bodyCompact,
    maxWidth: dp(320),
    color: light.textSecondary,
    textAlign: 'left',
  },
});
