import { base58, base64nopad } from '@scure/base';
import type { AuthorizationResult } from '@solana-mobile/mobile-wallet-adapter-protocol';
import { verifySignIn } from '@solana/wallet-standard-util';
import { randomUUID } from 'expo-crypto';

const CHALLENGE_LIFETIME_MS = 5 * 60_000;

export const mobileWalletChain = 'solana:mainnet';

export function createMobileWalletSignInPayload(origin: string) {
  const issuedAtMs = Date.now();
  return {
    domain: new URL(origin).host,
    uri: origin,
    statement: 'Sign in to Perpal.',
    version: '1',
    chainId: mobileWalletChain,
    nonce: randomUUID().replace(/-/gu, ''),
    issuedAt: new Date(issuedAtMs).toISOString(),
    expirationTime: new Date(issuedAtMs + CHALLENGE_LIFETIME_MS).toISOString(),
  };
}

export function normalizeMobileWalletBase64(value: string): string {
  return value.replace(/-/gu, '+').replace(/_/gu, '/').replace(/=+$/u, '');
}

/** Verifies the exact, unexpired challenge for an account covered by the returned grant. */
export function verifyMobileWalletSignIn(
  authorization: Pick<AuthorizationResult, 'accounts' | 'sign_in_result'>,
  payload: ReturnType<typeof createMobileWalletSignInPayload>,
): string {
  try {
    const result = authorization.sign_in_result;
    const now = Date.now();
    if (!result || (result.signature_type !== undefined && result.signature_type !== 'ed25519') ||
        now < Date.parse(payload.issuedAt) || now >= Date.parse(payload.expirationTime) ||
        result.address.length > 44 || result.signature.length > 88 || result.signed_message.length > 1_024) {
      throw new Error('Invalid sign-in proof.');
    }

    const encodedKey = normalizeMobileWalletBase64(result.address);
    const publicKey = base64nopad.decode(encodedKey);
    if (publicKey.length !== 32 || !authorization.accounts.some(
      (account) => normalizeMobileWalletBase64(account.address) === encodedKey,
    )) throw new Error('The signed account is unauthorized.');

    const address = base58.encode(publicKey);
    if (!verifySignIn(payload, {
      account: { address, publicKey, chains: [mobileWalletChain], features: [] },
      signedMessage: base64nopad.decode(normalizeMobileWalletBase64(result.signed_message)),
      signature: base64nopad.decode(normalizeMobileWalletBase64(result.signature)),
    })) throw new Error('Invalid sign-in signature.');

    return address;
  } catch {
    throw new Error('Wallet signature unavailable.');
  }
}
