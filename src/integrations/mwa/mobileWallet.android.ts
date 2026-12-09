import {
  SolanaMobileWalletAdapterErrorCode,
  SolanaMobileWalletAdapterProtocolErrorCode,
  transact,
  type AuthorizationResult,
} from '@solana-mobile/mobile-wallet-adapter-protocol';
import { base58, base64 } from '@scure/base';
import { TurboModuleRegistry } from 'react-native';

import {
  MobileWalletReconnectError,
  parseWalletGrant,
  type MobileWalletGrant,
} from './mobileWalletGrant';

const identity = { name: 'Perpal' };
const chain = 'solana:mainnet';

export const mobileWalletSupported = TurboModuleRegistry.get('SolanaMobileWalletAdapter') !== null;

function walletAddress(encoded: string): string {
  const publicKey = base64.decode(encoded);
  if (publicKey.length !== 32) throw new MobileWalletReconnectError();
  return base58.encode(publicKey);
}

function grantFrom(result: AuthorizationResult, address: string, walletUri?: string) {
  return parseWalletGrant({
    address,
    token: result.auth_token,
    walletUri: result.wallet_uri_base || walletUri,
  });
}

export async function connectMobileWallet(): Promise<MobileWalletGrant> {
  return transact(async (wallet) => {
    const authorization = await wallet.authorize({ chain, identity });
    const account = authorization.accounts[0];
    if (account === undefined) throw new Error('Select a wallet account.');
    return grantFrom(authorization, walletAddress(account.address));
  });
}

export async function signMobileWalletTransaction(
  grant: MobileWalletGrant,
  transaction: Uint8Array,
  onAuthorized: (grant: MobileWalletGrant) => Promise<void>,
): Promise<Uint8Array> {
  return transact(async (wallet) => {
    const result = await wallet.authorize({
      addresses: [base64.encode(base58.decode(grant.address))],
      auth_token: grant.token,
      chain,
      identity,
    }).catch((cause: unknown) => {
      if (errorCode(cause) === SolanaMobileWalletAdapterProtocolErrorCode.ERROR_AUTHORIZATION_FAILED) {
        throw new MobileWalletReconnectError();
      }
      if (wasCancelled(cause)) throw new Error('Signing cancelled.');
      throw new Error('Wallet approval unavailable.');
    });
    if (!result.accounts.some((account) => walletAddress(account.address) === grant.address)) {
      throw new MobileWalletReconnectError();
    }
    await onAuthorized(grantFrom(result, grant.address, grant.walletUri));

    try {
      const { signed_payloads: [signed] } = await wallet.signTransactions({
        payloads: [base64.encode(transaction)],
      });
      if (signed === undefined) throw new Error('Wallet signature unavailable.');
      return base64.decode(signed);
    } catch (cause) {
      if (errorCode(cause) === -32601) throw new Error('Wallet can’t sign separately.');
      if (wasCancelled(cause)) throw new Error('Signing cancelled.');
      throw new Error('Wallet signature unavailable.');
    }
  }, grant.walletUri === undefined ? undefined : { baseUri: grant.walletUri });
}

function wasCancelled(cause: unknown) {
  const code = errorCode(cause);
  return code === SolanaMobileWalletAdapterProtocolErrorCode.ERROR_NOT_SIGNED ||
    code === SolanaMobileWalletAdapterErrorCode.ERROR_ASSOCIATION_CANCELLED;
}

function errorCode(cause: unknown) {
  return cause instanceof Error && 'code' in cause ? cause.code : null;
}
