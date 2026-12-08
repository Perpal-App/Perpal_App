import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInLeft, FadeInRight } from 'react-native-reanimated';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { AuthTextAction, PrivyFooter } from '@/features/auth/components/AuthFormPrimitives';
import { AuthMethodsForm } from '@/features/auth/components/AuthMethodsForm';
import { PrivyOtpInput } from '@/features/auth/components/PrivyOtpInput';
import {
  usePrivyAuth,
  type PrivyAuthErrorKind,
  type SocialAuthProvider,
} from '@/integrations/privy/usePrivyAuth';
import { useMobileWalletSession } from '@/integrations/mwa/MobileWalletSessionProvider';
import { mobileWalletSupported } from '@/integrations/mwa/mobileWallet';
import { layout, light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';
type AuthStep = 'methods' | 'otp';
type PendingAction = 'send-email' | 'verify-email' | 'wallet' | SocialAuthProvider;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_LENGTH = 6;
const RESEND_DELAY_SECONDS = 30;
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

/**
 * Email entry and social methods share the first view; only a
 * successful code request swaps its inner content to confirmation-code entry.
 * The root auth guard observes successful login and owns the route transition.
 */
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
  const actionInFlight = useRef(false);
  const [step, setStep] = useState<AuthStep>('methods');
  const [walletSelected, setWalletSelected] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    onMessageChange(message);
  }, [message, onMessageChange]);
  // Nothing outlives the form: clear the character's message when it unmounts.
  useEffect(() => () => onMessageChange(null), [onMessageChange]);
  const [emailError, setEmailError] = useState(false);
  const [resendRemaining, setResendRemaining] = useState(0);
  // Which provider the pending attempt belongs to. `pending` is cleared in `finally`, before the SDK
  // has necessarily settled its own state, so the error effect cannot read the provider from it.
  const [lastSocialProvider, setLastSocialProvider] =
    useState<SocialAuthProvider>('google');
  const oauthState = auth.oauthState;
  // Once the unauthenticated flow has appeared, keep that exact subtree mounted
  // through Privy's transient readiness/user changes during an OAuth handoff.
  // The root guard performs the post-login route replacement once the session
  // becomes authoritative.
  const shouldPresentAuthFlow = auth.isReady && !auth.isAuthenticated;
  const [hasPresentedAuthFlow, setHasPresentedAuthFlow] = useState(
    shouldPresentAuthFlow,
  );

  if (shouldPresentAuthFlow && !hasPresentedAuthFlow) {
    setHasPresentedAuthFlow(true);
  }

  const keepAuthFlowMounted = hasPresentedAuthFlow || pending !== null;
  const isBusy =
    !auth.isReady ||
    !mobile.ready ||
    auth.initializationError !== null ||
    pending !== null ||
    auth.emailState.status === 'sending-code' ||
    auth.emailState.status === 'submitting-code' ||
    oauthState.status === 'loading';

  useEffect(() => {
    if (resendRemaining <= 0) {
      return;
    }

    const timer = setTimeout(
      () => setResendRemaining((remaining) => Math.max(remaining - 1, 0)),
      1000,
    );

    return () => clearTimeout(timer);
  }, [resendRemaining]);

  // Privy reports some OAuth failures by moving `oauthState` to `error` rather than by rejecting
  // `login()`. Nothing read that state, so those attempts ended with the sheet exactly as it was:
  // no banner, no log, nothing to act on. `isBusy` only ever consulted `status === 'loading'`.
  useEffect(() => {
    if (oauthState.status !== 'error') return;

    const kind = auth.getErrorKind(oauthState.error);
    if (kind === 'cancelled') return;

    setMessage(socialFailureMessage(kind, lastSocialProvider));
  }, [auth.getErrorKind, lastSocialProvider, oauthState]);

  // Alerts are transient: dismiss the banner (and any red input state) shortly
  // after it appears so a stale error never lingers on screen.
  useEffect(() => {
    if (!message) {
      return;
    }

    const timer = setTimeout(() => {
      setMessage(null);
      setEmailError(false);
    }, MESSAGE_DISMISS_MS);

    return () => clearTimeout(timer);
  }, [message]);

  if (auth.initializationError && !keepAuthFlowMounted) {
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
  if (!auth.isReady && !keepAuthFlowMounted) {
    return <View accessibilityLabel="Preparing secure sign in" style={styles.pending} />;
  }

  // A restored authenticated `/access` route can survive for one transition
  // frame while the root Stack remounts. Never expose auth UI or logout here.
  if (auth.isAuthenticated && !keepAuthFlowMounted) {
    return <View style={styles.pending} />;
  }

  const handleSendCode = async () => {
    if (isBusy || actionInFlight.current) return;
    const normalizedEmail = email.trim();

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setEmailError(true);
      setMessage(
        normalizedEmail.length === 0
          ? 'Enter your email address.'
          : 'Check your email address.',
      );
      return;
    }

    actionInFlight.current = true;
    setPending('send-email');
    setEmailError(false);
    setMessage(null);

    try {
      await auth.sendEmailCode(normalizedEmail);
      setEmail(normalizedEmail);
      setCode('');
      setResendRemaining(RESEND_DELAY_SECONDS);
      setStep('otp');
    } catch (error) {
      const kind = auth.getErrorKind(error);

      setEmailError(true);
      setMessage(
        kind === 'configuration'
          ? 'Email sign-in is off.'
          : kind === 'rate-limited'
            ? 'Too many tries. Wait a moment.'
            : kind === 'network'
              ? 'Check your connection.'
              : 'Couldn’t send a code. Retry.',
      );
    } finally {
      actionInFlight.current = false;
      setPending(null);
    }
  };

  const handleVerifyCode = async (verificationCode = code) => {
    if (verificationCode.length !== OTP_LENGTH || isBusy || actionInFlight.current) {
      if (verificationCode.length !== OTP_LENGTH) {
        setMessage('Enter the 6-digit code.');
      }
      return;
    }

    actionInFlight.current = true;
    setPending('verify-email');
    setMessage(null);

    try {
      const authenticated = await auth.verifyEmailCode({
        email,
        code: verificationCode,
      });

      if (!authenticated) {
        setMessage('Wrong code. Try again.');
      }
    } catch (error) {
      const kind = auth.getErrorKind(error);

      setMessage(
        kind === 'network'
          ? 'Check your connection.'
          : kind === 'rate-limited'
            ? 'Too many tries. Wait a moment.'
            : 'Code expired. Get a new one.',
      );
    } finally {
      actionInFlight.current = false;
      setPending(null);
    }
  };

  const handleSocialLogin = async (provider: SocialAuthProvider) => {
    if (isBusy || actionInFlight.current) return;
    actionInFlight.current = true;
    setPending(provider);
    setLastSocialProvider(provider);
    setEmailError(false);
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
    if (isBusy || actionInFlight.current) return;
    actionInFlight.current = true;
    Keyboard.dismiss();
    setPending('wallet');
    setEmailError(false);
    setMessage(null);
    try {
      await mobile.connect();
    } catch (cause) {
      const code = cause instanceof Error && 'code' in cause ? cause.code : null;
      if (code === 'ERROR_WALLET_NOT_FOUND') setMessage('Install a Solana wallet.');
      else if (code !== 'ERROR_ASSOCIATION_CANCELLED' && code !== -1) {
        setMessage('Wallet didn’t connect. Retry.');
      }
    } finally {
      actionInFlight.current = false;
      setPending(null);
    }
  };

  const heading =
    step === 'otp'
      ? { title: 'Enter confirmation code', body: `Please check ${email} for a message with your login code.` }
      : { title: 'Get Started', body: null };
  const canChooseWallet = step === 'methods' && mobileWalletSupported;
  const resendDisabled = isBusy || resendRemaining > 0;
  const resendLabel = resendRemaining > 0 ? `Resend in ${resendRemaining}s` : 'Resend code';

  // Keyed by step, so changing step springs the new view in from the side it belongs to.
  return (
    <Animated.View
      entering={(step === 'otp' ? FadeInRight : FadeInLeft).springify().damping(16).stiffness(170)}
      key={step}
      style={styles.screen}
    >
      <View style={[styles.heading, canChooseWallet && styles.methodHeading]}>
        <Text accessibilityRole="header" style={styles.title}>{heading.title}</Text>
        {heading.body ? <Text style={styles.body}>{heading.body}</Text> : null}
        {canChooseWallet ? (
          <AuthTextAction
            disabled={isBusy}
            label={walletSelected ? 'Use email' : 'Use wallet'}
            onPress={() => {
              if (actionInFlight.current) return;
              Keyboard.dismiss();
              setWalletSelected((selected) => !selected);
              setEmailError(false);
              setMessage(null);
            }}
            style={styles.methodToggle}
          />
        ) : null}
      </View>
      {step === 'otp' ? (
        <View style={styles.form}>
          <PrivyOtpInput
            editable={!isBusy}
            error={message !== null}
            onChangeText={(value) => {
              setCode(value);
              setMessage(null);
            }}
            onComplete={(value) => void handleVerifyCode(value)}
            value={code}
          />
          <ChunkyButton
            disabled={isBusy}
            label="Continue"
            loading={pending === 'verify-email'}
            onPress={() => void handleVerifyCode()}
          />
          <View style={styles.inlineActions}>
            <AuthTextAction
              disabled={resendDisabled}
              label={resendLabel}
              onPress={() => void handleSendCode()}
            />
            <AuthTextAction
              disabled={isBusy}
              label="Change email"
              onPress={() => {
                setStep('methods');
                setCode('');
                setEmailError(false);
                setMessage(null);
              }}
            />
          </View>
        </View>
      ) : (
        <AuthMethodsForm
          email={email}
          emailError={emailError}
          isBusy={isBusy}
          onChangeEmail={(value) => {
            setEmail(value);
            setEmailError(false);
            setMessage(null);
          }}
          onConnectWallet={() => void handleConnectWallet()}
          onSendCode={() => void handleSendCode()}
          onSocialLogin={(provider) => void handleSocialLogin(provider)}
          pending={pending}
          walletSelected={walletSelected}
        />
      )}
      <PrivyFooter />
    </Animated.View>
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
  heading: {
    alignItems: 'flex-start',
    gap: spacing.xxs,
  },
  methodHeading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
  },
  methodToggle: {
    minHeight: layout.minTouchTarget,
  },
  form: {
    alignSelf: 'stretch',
    gap: spacing.sm,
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
  inlineActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
});
