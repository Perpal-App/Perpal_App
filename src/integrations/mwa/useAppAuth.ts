import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePrivyAuth } from '@/integrations/privy/usePrivyAuth';
import { readProfileName, subscribeProfileName } from '@/storage/profileName';
import { readOrRecordProfileJoin } from '@/storage/profileStats';
import { useMobileWalletSession } from './MobileWalletSessionProvider';

/** Shown wherever the person's name goes until they have one: a new wallet sign-in has none. */
export const FALLBACK_PROFILE_NAME = 'Perpal member';

/**
 * The wallet grant provides a sign-in independent of the Privy session.
 *
 * `profile.name` is the name the person set on this device, else the one their sign-in provider gives;
 * `displayName` is that or `FALLBACK_PROFILE_NAME`, so Home and Profile always show the same name.
 * `accountKey` names the signed-in account for local preferences (the editable name); null signed out.
 */
export function useAppAuth() {
  const mobile = useMobileWalletSession();
  const privy = usePrivyAuth();
  const accountKey = mobile.session !== null
    ? `wallet:${mobile.session.address}`
    : privy.accountId === null ? null : `privy:${privy.accountId}`;
  const readChosen = useCallback(() => readProfileName(accountKey), [accountKey]);
  const chosen = useSyncExternalStore(subscribeProfileName, readChosen, readChosen);
  const isAuthenticated = mobile.session !== null || (mobile.ready && privy.isAuthenticated);
  const providerJoinedAtMs = mobile.session === null ? privy.profile.joinedAtMs : null;
  const [localJoin, setLocalJoin] = useState<{ accountKey: string; joinedAtMs: number } | null>(null);

  useEffect(() => {
    if (!isAuthenticated || accountKey === null || providerJoinedAtMs !== null) return;
    const joinedAtMs = readOrRecordProfileJoin(accountKey);
    if (joinedAtMs !== null) setLocalJoin({ accountKey, joinedAtMs });
  }, [accountKey, isAuthenticated, providerJoinedAtMs]);

  const joinedAtMs = providerJoinedAtMs ?? (
    isAuthenticated && localJoin !== null && localJoin.accountKey === accountKey ? localJoin.joinedAtMs : null
  );

  if (mobile.session !== null) {
    const name = chosen;
    return {
      isReady: true,
      isAuthenticated: true,
      initializationError: null,
      profile: { name, joinedAtMs },
      displayName: name ?? FALLBACK_PROFILE_NAME,
      accountKey,
      logout: mobile.disconnect,
      walletConnected: true,
    };
  }
  const name = chosen ?? privy.profile.name;
  return {
    isReady: mobile.ready && privy.isReady,
    isAuthenticated,
    initializationError: mobile.ready ? privy.initializationError : null,
    profile: { name, joinedAtMs },
    displayName: name ?? FALLBACK_PROFILE_NAME,
    accountKey,
    logout: privy.logout,
    walletConnected: false,
  };
}
