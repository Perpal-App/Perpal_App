import { resolveRootRouteMode, resolveStartupSession } from '@/navigation/rootRouteMode';

describe('startup session resolution', () => {
  const restoring = {
    walletConnected: false, walletConnecting: false, canOpenWalletSignIn: true,
    isReady: false, isAuthenticated: false, initializationError: null,
  };

  it('keeps onboarding unmounted when Android finishes checking for a wallet before Privy', () => {
    const snapshots = [
      { ...restoring, canOpenWalletSignIn: false },
      restoring,
      { ...restoring, isAuthenticated: true },
      { ...restoring, isReady: true, isAuthenticated: true },
    ];
    expect(snapshots.map(auth => resolveStartupSession(auth, false)))
      .toEqual([null, null, null, 'authenticated']);
  });

  it('waits for a restored session when native wallet sign-in is unavailable', () => {
    const embedded = { ...restoring, canOpenWalletSignIn: false };
    expect(resolveStartupSession(embedded, false)).toBeNull();
    expect(resolveStartupSession({ ...embedded, isAuthenticated: true, isReady: true }, false))
      .toBe('authenticated');
  });

  it('allows a restored mobile wallet even when Privy has not initialized', () => {
    expect(resolveStartupSession({ ...restoring, walletConnected: true, isAuthenticated: true }, false))
      .toBe('authenticated');
  });

  it('supports explicit sign-out, fresh installs, cancelled connections and sign-in handoff', () => {
    const loggedOut = { ...restoring, isReady: true };
    expect(resolveStartupSession(loggedOut, false)).toBe('unauthenticated');
    expect(resolveStartupSession({ ...loggedOut, walletConnecting: true }, false)).toBeNull();
    expect(resolveStartupSession(loggedOut, false)).toBe('unauthenticated');
    expect(resolveStartupSession({ ...loggedOut, walletConnected: true, isAuthenticated: true }, false))
      .toBe('authenticated');
  });

  it('keeps transient initialization errors behind the launch screen and preserves Android fallback', () => {
    const failed = { ...restoring, initializationError: new Error('Offline'), isReady: true };
    expect(resolveStartupSession(failed, false)).toBeNull();
    expect(resolveStartupSession(failed, true)).toBe('unauthenticated');
    expect(resolveStartupSession({ ...failed, canOpenWalletSignIn: false }, true)).toBeNull();
    expect(resolveStartupSession({ ...failed, isAuthenticated: true }, true)).toBeNull();
    expect(resolveStartupSession({ ...failed, walletConnected: true, isAuthenticated: true }, false))
      .toBe('authenticated');
  });
});

describe('resolveRootRouteMode', () => {
  it('opens sign-in directly when the user is signed out', () => {
    expect(
      resolveRootRouteMode({
        isAuthenticated: false,
        isAwaitingEntry: false,
      }),
    ).toBe('auth');
  });

  it('keeps the sign-in success screen until the user confirms entry', () => {
    expect(
      resolveRootRouteMode({
        isAuthenticated: true,
        isAwaitingEntry: true,
      }),
    ).toBe('auth');
  });

  it('opens the app directly for a restored session', () => {
    expect(
      resolveRootRouteMode({
        isAuthenticated: true,
        isAwaitingEntry: false,
      }),
    ).toBe('app');
  });
});
