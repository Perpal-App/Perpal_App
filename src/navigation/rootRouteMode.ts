export type RootRouteMode = 'app' | 'auth';
export type ResolvedSession = 'authenticated' | 'unauthenticated';

type StartupAuth = {
  walletConnected: boolean;
  walletConnecting: boolean;
  canOpenWalletSignIn: boolean;
  isReady: boolean;
  isAuthenticated: boolean;
  initializationError: Error | null;
};

/** An empty native wallet slot says nothing about the embedded session still restoring. */
export function resolveStartupSession(auth: StartupAuth, retriesExhausted: boolean): ResolvedSession | null {
  if (auth.walletConnected) return 'authenticated';
  if (auth.walletConnecting) return null;
  if (auth.initializationError !== null) {
    // Keep the native Android sign-in option usable after social recovery has failed.
    return retriesExhausted && auth.canOpenWalletSignIn && !auth.isAuthenticated ? 'unauthenticated' : null;
  }
  if (!auth.isReady) return null;
  return auth.isAuthenticated ? 'authenticated' : 'unauthenticated';
}

type RootRouteModeInput = {
  isAuthenticated: boolean;
  isAwaitingEntry: boolean;
};

/** Keep exactly one root route group available for every resolved session. */
export function resolveRootRouteMode({
  isAuthenticated,
  isAwaitingEntry,
}: RootRouteModeInput): RootRouteMode {
  return isAuthenticated && !isAwaitingEntry ? 'app' : 'auth';
}
