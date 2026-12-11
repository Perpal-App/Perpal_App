import {
  SolanaMobileWalletAdapterErrorCode,
  SolanaMobileWalletAdapterProtocolErrorCode,
  transact,
  type AuthorizationResult,
} from '@solana-mobile/mobile-wallet-adapter-protocol';
import { base58, base64, base64nopad } from '@scure/base';
import { TurboModuleRegistry } from 'react-native';

import { assertWalletApprovalCurrent, type WalletApproval } from '@/integrations/solana/reviewedWalletMessage';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';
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

const bridge = TurboModuleRegistry.get('SolanaMobileWalletAdapter') as { endSession(): Promise<boolean> } | null;
export const mobileWalletSupported = bridge !== null;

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
  try {
    return await transact(async (wallet) => {
      const payload = createMobileWalletSignInPayload(origin);
      // The SDK can request the SIWS signature in this same session on legacy wallets.
      const authorization = await wallet.authorize({
        chain: mobileWalletChain,
        identity: appIdentity(origin),
        sign_in_payload: payload,
      });
      return grantFrom(authorization, verifyMobileWalletSignIn(authorization, payload), origin);
    });
  } catch (cause) {
    if (wasCancelled(cause)) throw new TransactionSigningError('Wallet connection cancelled.', 'wallet_cancelled');
    throw cause;
  }
}

export async function signMobileWalletTransaction(
  grant: MobileWalletGrant,
  transaction: Uint8Array,
  onAuthorized: (grant: MobileWalletGrant) => void,
  approval?: WalletApproval,
): Promise<Uint8Array> {
  assertWalletApprovalCurrent(approval);
  if (grant.signInOrigin !== configuredMobileWalletOrigin()) throw new MobileWalletReconnectError();
  const account = base64.encode(base58.decode(grant.address));
  const expectedAccount = normalizeMobileWalletBase64(account);
  const params = { chain: mobileWalletChain, identity: appIdentity(grant.signInOrigin) } as const;
  const payload = base64.encode(transaction);
  let updatedGrant: MobileWalletGrant | null = null;
  let verifiedWalletLink = grant.token === null ? undefined : grant.walletUri;
  const config = {
    ...(grant.walletUri === undefined ? {} : { baseUri: grant.walletUri }),
    ...(approval?.expiresAtMs === undefined ? {} : { approvalExpiresAtMs: approval.expiresAtMs }),
  };
  const cancel = () => { if (bridge) void bridge.endSession().catch(() => undefined); };

  approval?.signal?.addEventListener('abort', cancel, { once: true });
  try {
    const signed = await transact(async (wallet) => {
      assertWalletApprovalCurrent(approval);
      const renew = () => {
        assertWalletApprovalCurrent(approval);
        return wallet.authorize({ ...params, addresses: [account] });
      };
      const result = await (grant.token === null
        ? renew()
        : wallet.authorize({ ...params, auth_token: grant.token })).catch(async (cause: unknown) => {
        const selectedByAndroid = errorCode(cause) === 'ERROR_WALLET_AUTH_REQUIRED';
        if (grant.token === null || (!selectedByAndroid && !authorizationFailed(cause))) throw cause;
        if (selectedByAndroid) verifiedWalletLink = undefined;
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
      const current = grantFrom(result, grant.address, grant.signInOrigin, verifiedWalletLink);
      updatedGrant = current;

      try {
        assertWalletApprovalCurrent(approval);
        const { signed_payloads } = await wallet.signTransactions({ payloads: [payload] });
        const signed = signed_payloads[0];
        if (signed_payloads.length !== 1 || typeof signed !== 'string' || signed.length === 0) {
          throw new Error('Wallet signature unavailable.');
        }
        return base64nopad.decode(normalizeMobileWalletBase64(signed));
      } catch (cause) {
        if (cause instanceof TransactionSigningError || wasCancelled(cause) || walletTransportFailed(cause)) throw cause;
        if (authorizationFailed(cause)) {
          updatedGrant = { ...current, token: null };
          throw new Error('Wallet access expired. Retry.');
        }
        if (errorCode(cause) === -32601) throw new Error('Wallet can’t sign separately.');
        if (typeof errorCode(cause) === 'number') {
          throw new TransactionSigningError('Wallet declined signing.', 'wallet_rejected');
        }
        throw new Error('Wallet signature unavailable.');
      }
    }, config);
    assertWalletApprovalCurrent(approval);
    return signed;
  } catch (cause) {
    assertWalletApprovalCurrent(approval);
    if (wasCancelled(cause)) throw new TransactionSigningError('Signing cancelled.', 'wallet_cancelled');
    throw cause;
  } finally {
    approval?.signal?.removeEventListener('abort', cancel);
    if (updatedGrant !== null && !approval?.signal?.aborted) onAuthorized(updatedGrant);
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
    case 'ERROR_APPROVAL_EXPIRED':
    case 'ERROR_HOST_NOT_RESUMED':
    case 'ERROR_SESSION_BUSY':
      return true;
    default:
      return false;
  }
}

function errorCode(cause: unknown) {
  return cause instanceof Error && 'code' in cause ? cause.code : null;
}
