import {
  SolanaMobileWalletAdapterErrorCode,
  SolanaMobileWalletAdapterProtocolErrorCode,
  transact,
  type AuthorizationResult,
} from '@solana-mobile/mobile-wallet-adapter-protocol';
import { base58, base64 } from '@scure/base';
import { TurboModuleRegistry } from 'react-native';

import {
  configuredMobileWalletOrigin,
  MobileWalletReconnectError,
  parseWalletGrant,
  type MobileWalletGrant,
} from './mobileWalletGrant';
import { createMobileWalletSignInPayload, mobileWalletChain, verifyMobileWalletSignIn } from './mobileWalletSignIn';

function appIdentity(origin: string) {
  return { name: 'Perpal', uri: origin, icon: '/perpal-icon.png' };
}

export const mobileWalletSupported = TurboModuleRegistry.get('SolanaMobileWalletAdapter') !== null;

function walletAddress(encoded: string): string {
  const publicKey = base64.decode(encoded);
  if (publicKey.length !== 32) throw new MobileWalletReconnectError();
  return base58.encode(publicKey);
}

function grantFrom(result: AuthorizationResult, address: string, signInOrigin: string, walletUri?: string) {
  return parseWalletGrant({
    address,
    token: result.auth_token,
    signInOrigin,
    walletUri: result.wallet_uri_base || walletUri,
  });
}

export async function connectMobileWallet(): Promise<MobileWalletGrant> {
  const origin = configuredMobileWalletOrigin();
  return transact(async (wallet) => {
    const payload = createMobileWalletSignInPayload(origin);
    // The installed MWA SDK uses signMessages in this session if the wallet lacks native SIWS.
    const authorization = await wallet.authorize({
      chain: mobileWalletChain,
      identity: appIdentity(origin),
      sign_in_payload: payload,
    });
    return grantFrom(authorization, verifyMobileWalletSignIn(authorization, payload), origin);
  });
}

export async function signMobileWalletTransaction(
  grant: MobileWalletGrant,
  transaction: Uint8Array,
  onAuthorized: (grant: MobileWalletGrant) => Promise<void>,
): Promise<Uint8Array> {
  if (grant.signInOrigin !== configuredMobileWalletOrigin()) throw new MobileWalletReconnectError();
  return transact(async (wallet) => {
    const result = await wallet.authorize({
      addresses: [base64.encode(base58.decode(grant.address))],
      auth_token: grant.token,
      chain: mobileWalletChain,
      identity: appIdentity(grant.signInOrigin),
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
    await onAuthorized(grantFrom(result, grant.address, grant.signInOrigin, grant.walletUri));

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
