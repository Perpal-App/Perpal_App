import { PublicKey } from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';

export type MobileWalletGrant = {
  readonly address: string;
  /** A wallet can revoke transaction access independently of the verified Perpal sign-in. */
  readonly token: string | null;
  readonly signInOrigin: string;
  readonly walletUri?: string;
};

export class MobileWalletReconnectError extends Error {
  constructor() {
    super('Reconnect your wallet.');
  }
}

export function configuredMobileWalletOrigin(): string {
  const config = readAppConfig();
  if (!config.ok || config.value.mobileWalletOrigin === null) throw new Error('Wallet access unavailable.');
  return config.value.mobileWalletOrigin;
}

export function parseWalletGrant(value: unknown): MobileWalletGrant {
  if (typeof value !== 'object' || value === null ||
      !('address' in value) || typeof value.address !== 'string' ||
      !('token' in value) || (value.token !== null && (typeof value.token !== 'string' || value.token.length === 0)) ||
      !('signInOrigin' in value) || value.signInOrigin !== configuredMobileWalletOrigin()) {
    throw new MobileWalletReconnectError();
  }

  const address = new PublicKey(value.address).toBase58();
  if (address !== value.address) throw new MobileWalletReconnectError();

  let uri: URL | null = null;
  if ('walletUri' in value && typeof value.walletUri === 'string') {
    try { uri = new URL(value.walletUri); } catch { /* The wallet may omit a usable App Link. */ }
  }
  return {
    address,
    token: value.token,
    signInOrigin: value.signInOrigin,
    ...(uri?.protocol === 'https:' && !uri.username && !uri.password
      ? { walletUri: uri.href }
      : {}),
  };
}
