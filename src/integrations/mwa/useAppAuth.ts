import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { readPrivyProfile, usePrivySession } from '@/integrations/privy/usePrivyAuth';
import { readProfileName, subscribeProfileName } from '@/storage/profileName';
import { readOrRecordProfileJoin } from '@/storage/profileStats';
import { useMobileWalletSession } from './MobileWalletSessionProvider';
import { mobileWalletSupported } from './mobileWallet';

export const FALLBACK_PROFILE_NAME = 'Perpal member';

/** The route guard only needs session state. Profile preferences have their own subscribers. */
export function useAppAuth() {
  const mobile = useMobileWalletSession();
  const privy = usePrivySession();
  const walletConnected = mobile.session !== null;
  const user = walletConnected ? null : privy.user;
  const accountKey = mobile.session !== null
    ? `wallet:${mobile.session.address}`
    : user === null ? null : `privy:${user.id}`;

  return {
    accountKey,
    canOpenWalletSignIn: mobileWalletSupported && mobile.ready,
    initializationError: walletConnected || !mobile.ready ? null : privy.initializationError,
    isAuthenticated: walletConnected || (mobile.ready && !mobile.connecting && user !== null),
    isReady: walletConnected || (mobile.ready && privy.isReady),
    logout: walletConnected ? mobile.disconnect : privy.logout,
    user,
    walletConnecting: mobile.connecting,
    walletConnected,
  };
}

type AppAuth = ReturnType<typeof useAppAuth>;

export function useAppProfileName({ accountKey, user }: AppAuth) {
  const readChosen = useCallback(() => readProfileName(accountKey), [accountKey]);
  const chosen = useSyncExternalStore(subscribeProfileName, readChosen, readChosen);
  return chosen ?? readPrivyProfile(user).name;
}

export function useAppProfileJoinedAt({ accountKey, isAuthenticated, user }: AppAuth) {
  const providerJoinedAtMs = readPrivyProfile(user).joinedAtMs;
  const [localJoin, setLocalJoin] = useState<{ accountKey: string; joinedAtMs: number } | null>(null);

  useEffect(() => {
    if (!isAuthenticated || accountKey === null || providerJoinedAtMs !== null) return;
    const joinedAtMs = readOrRecordProfileJoin(accountKey);
    if (joinedAtMs !== null) setLocalJoin({ accountKey, joinedAtMs });
  }, [accountKey, isAuthenticated, providerJoinedAtMs]);

  return providerJoinedAtMs ?? (
    isAuthenticated && localJoin !== null && localJoin.accountKey === accountKey ? localJoin.joinedAtMs : null
  );
}

/** Record the first sign-in once for accounts with no provider date, even when Profile is unopened. */
export function ProfileJoinRecorder() {
  const { accountKey, isAuthenticated, user } = useAppAuth();
  const providerJoinedAtMs = readPrivyProfile(user).joinedAtMs;

  useEffect(() => {
    if (!isAuthenticated || accountKey === null || providerJoinedAtMs !== null) return;
    const signedInAt = Date.now();
    const idle = requestIdleCallback(() => readOrRecordProfileJoin(accountKey, signedInAt), { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, [accountKey, isAuthenticated, providerJoinedAtMs]);

  return null;
}
