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
  const { authorization, payload } = await transact(async (wallet) => {
    const payload = createMobileWalletSignInPayload(origin);
    // The installed MWA SDK uses signMessages in this session if the wallet lacks native SIWS.
    const authorization = await wallet.authorize({
      chain: mobileWalletChain,
      identity: appIdentity(origin),
      sign_in_payload: payload,
    });
    return { authorization, payload };
  });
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

  try {
    return await transact(async (wallet) => {
      const renew = () => wallet.authorize({ ...params, addresses: [account] });
      const result = await (grant.token === null
        ? renew()
        : wallet.authorize({ ...params, auth_token: grant.token })).catch(async (cause: unknown) => {
        if (grant.token === null || !authorizationFailed(cause)) throw cause;
        // Renew wallet access once in this association. The Perpal sign-in is already verified.
        await onAuthorized({ ...grant, token: null });
        return renew();
      }).catch((cause: unknown) => {
        if (wasCancelled(cause)) throw cause;
        throw new Error('Wallet access unavailable.');
      });
      if (!result.accounts.some(({ address }) =>
        typeof address === 'string' && normalizeMobileWalletBase64(address) === expectedAccount)) {
        await onAuthorized({ ...grant, token: null });
        throw new Error('Select the connected account.');
      }
      const current = grantFrom(result, grant.address, grant.signInOrigin, grant.walletUri);
      await onAuthorized(current);

      try {
        const { signed_payloads } = await wallet.signTransactions({ payloads: [base64.encode(transaction)] });
        const signed = signed_payloads[0];
        if (signed_payloads.length !== 1 || typeof signed !== 'string' || signed.length === 0) {
          throw new Error('Wallet signature unavailable.');
        }
        return base64nopad.decode(normalizeMobileWalletBase64(signed));
      } catch (cause) {
        if (wasCancelled(cause)) throw cause;
        if (authorizationFailed(cause)) {
          await onAuthorized({ ...current, token: null });
          throw new Error('Wallet access expired. Retry.');
        }
        if (errorCode(cause) === -32601) throw new Error('Wallet can’t sign separately.');
        throw new Error('Wallet signature unavailable.');
      }
    }, grant.walletUri === undefined ? undefined : { baseUri: grant.walletUri });
  } catch (cause) {
    if (wasCancelled(cause)) throw new Error('Signing cancelled.');
    throw cause;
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

function errorCode(cause: unknown) {
  return cause instanceof Error && 'code' in cause ? cause.code : null;
}
