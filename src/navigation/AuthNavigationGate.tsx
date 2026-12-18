import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { AppScreen } from '@/components/layout/AppScreen';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import {
  logPrivyInitFailure,
  PRIVY_INIT_RETRY_DELAYS_MS,
  usePrivyInitRetry,
} from '@/integrations/privy/privyInitRetry';
import { useAppAuth } from '@/integrations/mwa/useAppAuth';
import { AuthHandoffProvider } from '@/navigation/authHandoff';
import { LaunchTransition } from '@/navigation/LaunchTransition';
import { resolveRootRouteMode, resolveStartupSession, type ResolvedSession } from '@/navigation/rootRouteMode';
import { globalScreenOptions, renderStackScreen } from '@/navigation/screenOptions';
import { colors, layout, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

// A stalled SDK must offer recovery without guessing whether the user signed out.
const RESTORE_TIMEOUT_MS = 15_000;

/**
 * Owns the route tree for both authenticated and unauthenticated sessions.
 *
 * Keep the launch screen until the native wallet restores or both providers resolve.
 * Keep the last resolved session during a transient OAuth or native wallet handoff.
 *
 * The protected groups drop the old routes from history while the same native
 * stack transitions to the first allowed route. The tabs open at Home.
 */
export function AuthNavigationGate() {
  const auth = useAppAuth();
  const { initializationError, walletConnected, walletConnecting } = auth;
  const { attempt, retry } = usePrivyInitRetry();
  const retryDelay = PRIVY_INIT_RETRY_DELAYS_MS[attempt];
  const currentSession = resolveStartupSession(auth, retryDelay === undefined);
  const [lastResolvedSession, setLastResolvedSession] =
    useState<ResolvedSession | null>(currentSession);
  const signedOutAfterRestore = currentSession === 'unauthenticated' && initializationError === null;
  const [sawRestoredSignOut, setSawRestoredSignOut] = useState(signedOutAfterRestore);
  useEffect(() => { if (signedOutAfterRestore) setSawRestoredSignOut(true); }, [signedOutAfterRestore]);
  const isEnteringAuthenticatedSession = currentSession === 'authenticated' &&
    lastResolvedSession === 'unauthenticated' && (walletConnected || sawRestoredSignOut);
  // Set only for a sign-in that happens while the app is running, never for a
  // restored session, so a restart still goes straight to the tab shell.
  const [pendingEntry, setPendingEntry] = useState(false);

  useEffect(() => {
    if (currentSession === null || currentSession === lastResolvedSession) {
      return;
    }

    setPendingEntry(isEnteringAuthenticatedSession);
    setLastResolvedSession(currentSession);
  }, [currentSession, isEnteringAuthenticatedSession, lastResolvedSession]);

  const reduceMotion = useReducedMotion();
  const confirmEntry = useCallback(() => setPendingEntry(false), []);
  const session = currentSession ?? lastResolvedSession;
  const restoring = session === null && initializationError === null;
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  useEffect(() => {
    if (!restoring) return;
    const timeout = setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [restoring]);
  // Retrying Privy remounts its children. Let the native wallet finish before a retry.
  const startupError = session === null ? initializationError : null;
  const socialInitError = !walletConnecting && session !== 'authenticated' ? initializationError : null;
  useEffect(() => {
    if (socialInitError === null) return undefined;
    logPrivyInitFailure(socialInitError, attempt);
    if (retryDelay === undefined) return undefined;
    const timer = setTimeout(retry, retryDelay);
    return () => clearTimeout(timer);
  }, [attempt, retry, retryDelay, socialInitError]);
  // Include the transition render itself. Waiting for the effect would mount
  // the authenticated tree for one frame before returning to the handoff.
  const isAwaitingEntry =
    (pendingEntry || isEnteringAuthenticatedSession) &&
    session === 'authenticated';
  const handoff = useMemo(
    () => ({ isAwaitingEntry, confirmEntry }),
    [confirmEntry, isAwaitingEntry],
  );

  const routeMode = resolveRootRouteMode({
    isAuthenticated: session === 'authenticated',
    isAwaitingEntry,
  });
  const destination = (restoring && restoreTimedOut) || (startupError !== null && retryDelay === undefined)
    ? 'error'
    : session === null ? 'pending' : routeMode;
  const showApp = destination === 'app';

  return (
    <LaunchTransition destination={destination}>
      {destination === 'error' ? <SessionError onRetry={retry} /> : null}
      {destination === 'auth' || showApp ? (
        <AuthHandoffProvider value={handoff}>
          {/* The page colour behind the signed-in stack. A push cross-fades two screens, and halfway
              through neither is opaque, so whatever is behind them shows: that was the root's lavender
              launch backdrop, the purple tint on every push and pop. The signed-out screens keep it. */}
          <View style={[styles.stack, showApp && styles.stackApp]}>
            <Stack
              initialRouteName={showApp ? '(tabs)' : '(auth)'}
              screenLayout={renderStackScreen}
              screenOptions={globalScreenOptions}
            >
              <Stack.Protected guard={!showApp}>
                <Stack.Screen name="(auth)" options={{ animation: 'none', animationTypeForReplace: 'push' }} />
                <Stack.Screen name="index" options={{ animation: 'none', animationTypeForReplace: 'push' }} />
              </Stack.Protected>

              {/* Market details are root destinations so opening one never switches tabs. */}
              <Stack.Protected guard={showApp}>
                <Stack.Screen
                  name="(tabs)"
                  options={{ animationTypeForReplace: 'push', animation: reduceMotion ? 'none' : 'fade' }}
                />
                <Stack.Screen name="market/[venueRef]" />
                <Stack.Screen name="order-book/[venueRef]" />
                <Stack.Screen name="history" />
              <Stack.Screen name="portfolio-analysis" />
                <Stack.Screen name="search" />
                <Stack.Screen name="token/[mint]" />
                <Stack.Screen name="news/index" />
                <Stack.Screen name="perps-arena" />
              </Stack.Protected>
            </Stack>
          </View>
        </AuthHandoffProvider>
      ) : null}
    </LaunchTransition>
  );
}

/** Shown only after the automatic retries: a way to try again without closing the app. */
function SessionError({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <AppScreen>
      <View accessibilityRole="alert" style={styles.state}>
        <Text style={styles.title}>Can’t reach sign-in</Text>
        <Text style={styles.message}>Check your connection and try again.</Text>
        <ChunkyButton label="Try again" onPress={onRetry} style={styles.retry} />
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  stack: { flex: 1 },
  stackApp: { backgroundColor: colors.background },
  state: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenPadding,
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  message: {
    ...typography.bodyCompact,
    maxWidth: dp(360),
    color: colors.textSecondary,
    textAlign: 'center',
  },
  retry: { alignSelf: 'stretch', marginTop: spacing.sm },
});
