import {
  SolanaMobileWalletAdapterErrorCode,
  SolanaMobileWalletAdapterProtocolErrorCode,
  transact,
  type AuthorizationResult,
} from '@solana-mobile/mobile-wallet-adapter-protocol';
import { base58, base64, base64nopad } from '@scure/base';
import { TurboModuleRegistry } from 'react-native';

import {
  configuredMobileWalletOrigin,
  MobileWalletReconnectError,
  parseWalletGrant,
  type MobileWalletGrant,
} from './mobileWalletGrant';
import {
  createMobileWalletSignInPayload, mobileWalletChain, normalizeMobileWalletBase64, verifyMobileWalletSignIn,
} from './mobileWalletSignIn';

function appIdentity(origin: string) {
  return { name: 'Perpal', uri: origin, icon: '/perpal-icon.png' };
}

// The Android bridge can release the wallet as soon as it receives the final signature.
function approvalSession(baseUri?: string): { baseUri?: string; closeAfterApproval: true } {
  return baseUri === undefined ? { closeAfterApproval: true } : { baseUri, closeAfterApproval: true };
}

export const mobileWalletSupported = TurboModuleRegistry.get('SolanaMobileWalletAdapter') !== null;

function grantFrom(result: AuthorizationResult, address: string, signInOrigin: string, walletUri?: string) {
  if (typeof result.auth_token !== 'string' || result.auth_token.length === 0) {
    throw new Error('Wallet access unavailable.');
  }
  return parseWalletGrant({
    address,
    token: result.auth_token,
    signInOrigin,
    walletUri: result.wallet_uri_base || walletUri,
  });
}

export async function connectMobileWallet(): Promise<MobileWalletGrant> {
  const origin = configuredMobileWalletOrigin();
  const payload = createMobileWalletSignInPayload(origin);
  // The SDK requests a message signature in the same session if native SIWS is unavailable.
  const authorization = await transact((wallet) => wallet.authorize({
    chain: mobileWalletChain,
    identity: appIdentity(origin),
    sign_in_payload: payload,
  }), approvalSession());
  return grantFrom(authorization, verifyMobileWalletSignIn(authorization, payload), origin);
}

export async function signMobileWalletTransaction(
  grant: MobileWalletGrant,
  transaction: Uint8Array,
  onAuthorized: (grant: MobileWalletGrant) => Promise<void>,
): Promise<Uint8Array> {
  if (grant.signInOrigin !== configuredMobileWalletOrigin()) throw new MobileWalletReconnectError();
  const account = base64.encode(base58.decode(grant.address));
  const expectedAccount = normalizeMobileWalletBase64(account);
  const params = { chain: mobileWalletChain, identity: appIdentity(grant.signInOrigin) } as const;
  const payload = base64.encode(transaction);
  let updatedGrant: MobileWalletGrant | null = null;

  try {
    return await transact(async (wallet) => {
      const renew = () => wallet.authorize({ ...params, addresses: [account] });
      const result = await (grant.token === null
        ? renew()
        : wallet.authorize({ ...params, auth_token: grant.token })).catch(async (cause: unknown) => {
        if (grant.token === null || !authorizationFailed(cause)) throw cause;
        // Renew wallet access once in this association. The Perpal sign-in is already verified.
        updatedGrant = { ...grant, token: null };
        return renew();
      }).catch((cause: unknown) => {
        if (wasCancelled(cause) || walletTransportFailed(cause)) throw cause;
        throw new Error('Wallet access unavailable.');
      });
      if (!result.accounts.some(({ address }) =>
        typeof address === 'string' && normalizeMobileWalletBase64(address) === expectedAccount)) {
        updatedGrant = { ...grant, token: null };
        throw new Error('Select the connected account.');
      }
      const current = grantFrom(result, grant.address, grant.signInOrigin, grant.walletUri);
      updatedGrant = current;

      try {
        const { signed_payloads } = await wallet.signTransactions({ payloads: [payload] });
        const signed = signed_payloads[0];
        if (signed_payloads.length !== 1 || typeof signed !== 'string' || signed.length === 0) {
          throw new Error('Wallet signature unavailable.');
        }
        return base64nopad.decode(normalizeMobileWalletBase64(signed));
      } catch (cause) {
        if (wasCancelled(cause) || walletTransportFailed(cause)) throw cause;
        if (authorizationFailed(cause)) {
          updatedGrant = { ...current, token: null };
          throw new Error('Wallet access expired. Retry.');
        }
        if (errorCode(cause) === -32601) throw new Error('Wallet can’t sign separately.');
        throw new Error('Wallet signature unavailable.');
      }
    }, approvalSession(grant.walletUri));
  } catch (cause) {
    if (wasCancelled(cause)) throw new Error('Signing cancelled.');
    throw cause;
  } finally {
    if (updatedGrant !== null) await onAuthorized(updatedGrant);
  }
}

function authorizationFailed(cause: unknown) {
  return errorCode(cause) === SolanaMobileWalletAdapterProtocolErrorCode.ERROR_AUTHORIZATION_FAILED;
}

function wasCancelled(cause: unknown) {
  const code = errorCode(cause);
  return code === SolanaMobileWalletAdapterProtocolErrorCode.ERROR_NOT_SIGNED ||
    code === SolanaMobileWalletAdapterErrorCode.ERROR_ASSOCIATION_CANCELLED;
}

function walletTransportFailed(cause: unknown) {
  switch (errorCode(cause)) {
    case SolanaMobileWalletAdapterErrorCode.ERROR_SESSION_TIMEOUT:
    case SolanaMobileWalletAdapterErrorCode.ERROR_SESSION_CLOSED:
    case SolanaMobileWalletAdapterErrorCode.ERROR_ILLEGAL_TRANSPORT_STATE:
      return true;
    default:
      return false;
  }
}

function errorCode(cause: unknown) {
  return cause instanceof Error && 'code' in cause ? cause.code : null;
}
