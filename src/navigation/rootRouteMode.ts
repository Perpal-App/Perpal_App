export type RootRouteMode = 'app' | 'auth';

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
