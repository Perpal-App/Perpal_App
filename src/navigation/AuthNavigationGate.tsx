import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { usePrivyAuth } from '@/integrations/privy/usePrivyAuth';
import { AuthHandoffProvider } from '@/navigation/authHandoff';
import { LaunchTransition } from '@/navigation/LaunchTransition';
import { resolveRootRouteMode } from '@/navigation/rootRouteMode';
import { globalScreenOptions, renderStackScreen } from '@/navigation/screenOptions';
import { colors, layout, spacing, typography } from '@/theme/tokens';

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
  const destination = initializationError !== null
    ? 'error'
    : session === null ? 'pending' : routeMode;
  const showApp = destination === 'app';

  return (
    <LaunchTransition destination={destination}>
      {destination === 'error' ? <SessionError /> : null}
      {destination === 'auth' || showApp ? (
        <AuthHandoffProvider value={handoff}>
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
              <Stack.Screen name="market-chart/[venueRef]" />
            </Stack.Protected>
          </Stack>
        </AuthHandoffProvider>
      ) : null}
    </LaunchTransition>
  );
}

function SessionError() {
  return (
    <AppScreen>
      <View accessibilityRole="alert" style={styles.state}>
        <Text style={styles.title}>Session unavailable</Text>
        <Text style={styles.message}>
          We couldn’t verify your saved session. Check your connection, then
          close and reopen Perpal.
        </Text>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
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
    maxWidth: 360,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
