import {
  useLoginWithOAuth,
  usePrivy,
  usePrivyClient,
  type OAuthFlowState,
} from '@privy-io/expo';

import { resolvePrivyInitializationError } from '@/integrations/privy/privyInitialization';

export type SocialAuthProvider = 'google' | 'twitter';

export type SocialLoginInput = {
  provider: SocialAuthProvider;
};

export type PrivyAuthErrorKind =
  | 'cancelled'
  | 'configuration'
  | 'network'
  | 'rate-limited'
  | 'unavailable'
  | 'unknown';

/** What the profile shows about the signed-in person. Never an address. */
export type PrivyProfile = {
  /** From the linked Google or X account, else the part of the email before the @. */
  name: string | null;
  /** When the Privy account was created, in milliseconds. */
  joinedAtMs: number | null;
};

type PrivyAuth = {
  isReady: boolean;
  profile: PrivyProfile;
  /** The signed-in Privy user's id, for keying this device's local preferences; null when signed out. */
  accountId: string | null;
  isAuthenticated: boolean;
  initializationError: Error | null;
  oauthState: OAuthFlowState;
  loginWithSocial: (input: SocialLoginInput) => Promise<boolean>;
  getErrorKind: (error: unknown) => PrivyAuthErrorKind;
  logout: () => Promise<void>;
};

type PrivyErrorMetadata = {
  code: string | undefined;
  status: number | undefined;
  name: string | undefined;
};

function getPrivyErrorMetadata(error: unknown): PrivyErrorMetadata {
  if (typeof error !== 'object' || error === null) {
    return { code: undefined, status: undefined, name: undefined };
  }

  const candidate = error as Record<string, unknown>;

  return {
    code: typeof candidate.code === 'string' ? candidate.code : undefined,
    status: typeof candidate.status === 'number' ? candidate.status : undefined,
    name: typeof candidate.name === 'string' ? candidate.name : undefined,
  };
}

/**
 * Reduce SDK errors to stable categories that are safe for feature UI. In
 * development, log only non-sensitive metadata: never the email address, raw
 * response, or SDK message.
 */
function getErrorKind(error: unknown): PrivyAuthErrorKind {
  const metadata = getPrivyErrorMetadata(error);
  const code = metadata.code?.toLowerCase() ?? '';

  if (__DEV__) {
    console.warn('[Privy auth failure]', {
      code: metadata.code ?? 'unknown',
      status: metadata.status ?? 'unknown',
      name: metadata.name ?? 'unknown',
    });
  }

  if (code.endsWith('_was_cancelled_by_user') || code === 'mfa_canceled') {
    return 'cancelled';
  }

  if (
    code === 'invalid_native_app_id' ||
    code === 'configuration_error' ||
    code.includes('invalid_client') ||
    code.includes('client_not_found') ||
    code.includes('url_scheme') ||
    code.includes('allowed_origin') ||
    metadata.status === 401 ||
    metadata.status === 403
  ) {
    return 'configuration';
  }

  if (metadata.status === 429) {
    return 'rate-limited';
  }

  if (
    code.includes('network') ||
    code.includes('timeout') ||
    error instanceof TypeError
  ) {
    return 'network';
  }

  if (metadata.status !== undefined && metadata.status >= 500) {
    return 'unavailable';
  }

  return 'unknown';
}

/**
 * Narrow headless Privy adapter used by the inline auth UI.
 *
 * Feature components never import SDK hooks directly. The adapter owns provider
 * literals (`twitter` is Privy's ID for X), the OAuth return path, and safe
 * error categorization. Signup remains enabled so each method works as a unified
 * login-or-sign-up action. OAuth cancellation is thrown by SDK 0.70.6 and is
 * categorized so the UI can dismiss it quietly.
 */
type LinkedAccountLike = {
  type?: string;
  name?: string | null;
  username?: string | null;
  address?: string;
};

function readProfile(
  user: { created_at?: number; linked_accounts?: readonly unknown[] } | null,
): PrivyProfile {
  if (user === null) return { name: null, joinedAtMs: null };
  const accounts = (user.linked_accounts ?? []) as readonly LinkedAccountLike[];
  const social = accounts.find((account) =>
    (account.type === 'google_oauth' || account.type === 'twitter_oauth') &&
    typeof account.name === 'string' && account.name.trim().length > 0);
  const handle = accounts.find((account) =>
    account.type === 'twitter_oauth' && typeof account.username === 'string');
  const email = accounts.find((account) => account.type === 'email');
  const name = social?.name?.trim()
    ?? (handle?.username ? `@${handle.username}` : null)
    ?? (typeof email?.address === 'string' ? email.address.split('@')[0] ?? null : null);
  const joinedAtMs = typeof user.created_at === 'number' ? user.created_at * 1_000 : 0;
  return {
    name: name !== null && name.length > 0 ? name : null,
    joinedAtMs: joinedAtMs > 0 && Number.isFinite(new Date(joinedAtMs).getTime()) ? joinedAtMs : null,
  };
}

export function usePrivyAuth(): PrivyAuth {
  const { error, isReady, logout, user } = usePrivy();
  const client = usePrivyClient();
  const oauthLogin = useLoginWithOAuth();

  const loginWithSocial = async ({ provider }: SocialLoginInput) => {
    const authenticatedUser = await oauthLogin.login({
      provider,
      // Route groups are omitted from Expo Router URLs; `(auth)/access.tsx` is
      // reached at `/access`, yielding the deep link `perpal:///access`.
      redirectUri: '/access',
    });

    return authenticatedUser !== undefined;
  };

  return {
    isReady,
    profile: readProfile(user),
    accountId: user === null ? null : user.id,
    isAuthenticated: user !== null,
    initializationError: resolvePrivyInitializationError(error, isReady, client.app.getConfig() !== undefined),
    oauthState: oauthLogin.state,
    loginWithSocial,
    getErrorKind,
    logout,
  };
}
