import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64, base64urlnopad } from '@scure/base';
import { createSignInMessage } from '@solana/wallet-standard-util';

import { createMobileWalletSignInPayload, verifyMobileWalletSignIn } from '@/integrations/mwa/mobileWalletSignIn';

jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-2222-4333-8444-555555555555' }));

const origin = 'https://perpal.example';
const secretKey = new Uint8Array(32).fill(7);
const publicKey = ed25519.getPublicKey(secretKey);
const account = { address: base64.encode(publicKey) };
const otherAccount = { address: base64.encode(ed25519.getPublicKey(new Uint8Array(32).fill(8))) };

function signedProof(payload: ReturnType<typeof createMobileWalletSignInPayload>) {
  const message = createSignInMessage({ ...payload, address: base58.encode(publicKey) });
  return {
    address: base64urlnopad.encode(publicKey),
    signed_message: base64urlnopad.encode(message),
    signature: base64urlnopad.encode(ed25519.sign(message, secretKey)),
  };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-09T12:00:00.000Z'));
});

afterEach(() => { jest.useRealTimers(); });

it('signs in the verified account even when the wallet lists another account first', () => {
  const payload = createMobileWalletSignInPayload(origin);
  expect(verifyMobileWalletSignIn({
    accounts: [otherAccount, account],
    sign_in_result: signedProof(payload),
  }, payload)).toEqual(base58.encode(publicKey));
});

it('rejects an unsigned grant and a valid signature for an unauthorized account', () => {
  const payload = createMobileWalletSignInPayload(origin);
  expect(() => verifyMobileWalletSignIn({ accounts: [account] }, payload)).toThrow();
  expect(() => verifyMobileWalletSignIn({
    accounts: [otherAccount],
    sign_in_result: signedProof(payload),
  }, payload)).toThrow();
});

it('rejects a valid signature for another nonce or origin', () => {
  const payload = createMobileWalletSignInPayload(origin);
  for (const changed of [
    { ...payload, nonce: 'another1234nonce' },
    createMobileWalletSignInPayload('https://someone-else.example'),
  ]) {
    expect(() => verifyMobileWalletSignIn({ accounts: [account], sign_in_result: signedProof(changed) }, payload))
      .toThrow();
  }
});

it('rejects a corrupt or expired signature', () => {
  const payload = createMobileWalletSignInPayload(origin);
  const proof = signedProof(payload);
  expect(() => verifyMobileWalletSignIn({
    accounts: [account],
    sign_in_result: { ...proof, signature: base64.encode(new Uint8Array(64)) },
  }, payload)).toThrow();

  jest.setSystemTime(new Date(payload.expirationTime));
  expect(() => verifyMobileWalletSignIn({ accounts: [account], sign_in_result: proof }, payload)).toThrow();
});
