import type { MobileWalletGrant } from './mobileWalletGrant';

export const mobileWalletSupported = false;

export async function connectMobileWallet(): Promise<MobileWalletGrant> {
  throw new Error('Connect on Android.');
}

export async function signMobileWalletTransaction(
  _grant: MobileWalletGrant,
  _transaction: Uint8Array,
  _onAuthorized: (grant: MobileWalletGrant) => Promise<void>,
): Promise<Uint8Array> {
  throw new Error('Connect on Android.');
}
