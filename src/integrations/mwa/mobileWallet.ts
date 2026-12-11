import type { MobileWalletGrant } from './mobileWalletGrant';
import type { WalletApproval } from '@/integrations/solana/reviewedWalletMessage';

export const mobileWalletSupported = false;

export async function connectMobileWallet(): Promise<MobileWalletGrant> {
  throw new Error('Connect on Android.');
}

export async function signMobileWalletTransaction(
  _grant: MobileWalletGrant,
  _transaction: Uint8Array,
  _onAuthorized: (grant: MobileWalletGrant) => void,
  _approval?: WalletApproval,
): Promise<Uint8Array> {
  throw new Error('Connect on Android.');
}
