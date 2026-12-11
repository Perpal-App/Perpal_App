import { createContext, useContext } from 'react';

/**
 * Re-running Privy's initialization after it failed.
 *
 * The SDK initializes once per provider mount (`client.initialize()`, which reads stored tokens and
 * fetches the app's configuration) and never retries: one failed request, such as no network for the
 * first second after launch, left the app on an error screen until it was killed and reopened. The
 * boundary remounts the provider to try again; `attempt` counts the tries since the last success.
 */
export type PrivyInitRetry = {
  readonly attempt: number;
  readonly retry: () => void;
};

export const PrivyInitRetryContext = createContext<PrivyInitRetry>({
  attempt: 0,
  retry: () => undefined,
});

export function usePrivyInitRetry(): PrivyInitRetry {
  return useContext(PrivyInitRetryContext);
}

/** Automatic tries before the error screen is shown, and the wait before each (ms). */
export const PRIVY_INIT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

/** Development-only, redacted: the error's name, code, and status, never tokens or user data. */
export function logPrivyInitFailure(error: Error, attempt: number): void {
  if (!__DEV__) return;
  const candidate = error as Error & { readonly code?: unknown; readonly status?: unknown };
  console.warn('[Perpal Privy init failed]', {
    attempt,
    name: error.name,
    code: typeof candidate.code === 'string' ? candidate.code : 'unknown',
    status: typeof candidate.status === 'number' ? candidate.status : 'unknown',
    // Initialization messages name the failing step ("Network request failed", a config fetch);
    // they carry no user data. Capped, and dev builds only.
    message: error.message.slice(0, 160),
  });
}
