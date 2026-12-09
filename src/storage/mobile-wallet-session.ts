import * as SecureStore from 'expo-secure-store';

import { parseWalletGrant, type MobileWalletGrant } from '@/integrations/mwa/mobileWalletGrant';

const GRANT_KEY = 'perpal.mwa.grant.v1';

export async function readMobileWalletGrant(): Promise<MobileWalletGrant | null> {
  const stored = await SecureStore.getItemAsync(GRANT_KEY);
  // Pre-SIWS grants lack a verified sign-in origin and require one new approval.
  return stored === null ? null : parseWalletGrant(JSON.parse(stored));
}

export function saveMobileWalletGrant(grant: MobileWalletGrant): Promise<void> {
  return SecureStore.setItemAsync(GRANT_KEY, JSON.stringify(grant));
}

export function clearMobileWalletGrant(): Promise<void> {
  return SecureStore.deleteItemAsync(GRANT_KEY);
}
