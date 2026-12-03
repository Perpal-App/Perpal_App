import { resolveRootRouteMode } from '@/navigation/rootRouteMode';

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
