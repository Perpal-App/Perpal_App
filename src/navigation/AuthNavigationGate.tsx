import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import {
  logPrivyInitFailure,
  PRIVY_INIT_RETRY_DELAYS_MS,
  usePrivyInitRetry,
} from '@/integrations/privy/privyInitRetry';
import { usePrivyAuth } from '@/integrations/privy/usePrivyAuth';
import { AuthHandoffProvider } from '@/navigation/authHandoff';
import { LaunchTransition } from '@/navigation/LaunchTransition';
import { resolveRootRouteMode } from '@/navigation/rootRouteMode';
import { globalScreenOptions, renderStackScreen } from '@/navigation/screenOptions';
import { colors, layout, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

type ResolvedSession = 'authenticated' | 'unauthenticated';

/**
 * Owns the route tree for both authenticated and unauthenticated sessions.
 *
 * A non-null Privy user is immediately authoritative. A null user becomes
 * authoritative only after Privy is ready, preventing startup from treating an
 * unresolved persisted session as logged out. The last resolved session is kept
 * while readiness is transient (for example during an OAuth browser handoff).
 *
 * The Stack is keyed by the resolved session, so a restored `/access` history
 * cannot survive authentication: the authenticated tree remounts at `(tabs)`,
 * whose initial route is pinned to `home`.
 */
export function AuthNavigationGate() {
  const { initializationError, isAuthenticated, isReady } = usePrivyAuth();
  const { attempt, retry } = usePrivyInitRetry();
  // A failed start is retried a few times on a short backoff before anything is shown, so a launch
  // without network for a moment never lands on an error screen. Bounded, and cancelled on unmount.
  const retryDelay = PRIVY_INIT_RETRY_DELAYS_MS[attempt];
  const autoRetrying = initializationError !== null && retryDelay !== undefined;
  useEffect(() => {
    if (initializationError === null) return undefined;
    logPrivyInitFailure(initializationError, attempt);
    if (retryDelay === undefined) return undefined;
    const timer = setTimeout(retry, retryDelay);
    return () => clearTimeout(timer);
  }, [attempt, initializationError, retry, retryDelay]);
  const currentSession: ResolvedSession | null = isAuthenticated
    ? 'authenticated'
    : isReady && initializationError === null
      ? 'unauthenticated'
      : null;
  const [lastResolvedSession, setLastResolvedSession] =
    useState<ResolvedSession | null>(currentSession);
  // Set only for a sign-in that happens while the app is running, never for a
  // restored session, so a restart still goes straight to the tab shell.
  const [pendingEntry, setPendingEntry] = useState(false);

  useEffect(() => {
    if (currentSession === null || currentSession === lastResolvedSession) {
      return;
    }

    setPendingEntry(
      lastResolvedSession === 'unauthenticated' &&
        currentSession === 'authenticated',
    );
    setLastResolvedSession(currentSession);
  }, [currentSession, lastResolvedSession]);

  const confirmEntry = useCallback(() => setPendingEntry(false), []);
  const session = currentSession ?? lastResolvedSession;
  // Include the transition render itself. Waiting for the effect would mount
  // the authenticated tree for one frame before returning to the handoff.
  const isEnteringAuthenticatedSession =
    currentSession === 'authenticated' &&
    lastResolvedSession === 'unauthenticated';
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
  const destination = initializationError !== null && !autoRetrying
    ? 'error'
    : session === null || autoRetrying ? 'pending' : routeMode;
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
            key={showApp ? 'authenticated' : 'unauthenticated'}
            initialRouteName={showApp ? '(tabs)' : '(auth)'}
            screenLayout={renderStackScreen}
            screenOptions={globalScreenOptions}
          >
            <Stack.Protected guard={!showApp}>
              <Stack.Screen name="(auth)" options={{ animation: 'none' }} />
              <Stack.Screen name="index" options={{ animation: 'none' }} />
            </Stack.Protected>

            {/* Market details are root destinations so opening one never switches tabs. */}
            <Stack.Protected guard={showApp}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="market/[venueRef]" />
              <Stack.Screen name="order-book/[venueRef]" />
              <Stack.Screen name="history" />
              <Stack.Screen name="search" />
              <Stack.Screen name="token/[mint]" />
              <Stack.Screen name="news/index" />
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
