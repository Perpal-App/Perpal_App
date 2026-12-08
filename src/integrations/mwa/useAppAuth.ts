import { usePrivyAuth } from '@/integrations/privy/usePrivyAuth';

import { useMobileWalletSession } from './MobileWalletSessionProvider';

/** The wallet grant is an independent sign-in from the email and social session. */
export function useAppAuth() {
  const mobile = useMobileWalletSession();
  const privy = usePrivyAuth();
  if (mobile.session !== null) {
    return {
      isReady: true,
      isAuthenticated: true,
      initializationError: null,
      profile: { name: null, joinedAtMs: null },
      logout: mobile.disconnect,
      walletConnected: true,
    };
  }
  return {
    isReady: mobile.ready && privy.isReady,
    isAuthenticated: mobile.ready && privy.isAuthenticated,
    initializationError: mobile.ready ? privy.initializationError : null,
    profile: privy.profile,
    logout: privy.logout,
    walletConnected: false,
  };
}
