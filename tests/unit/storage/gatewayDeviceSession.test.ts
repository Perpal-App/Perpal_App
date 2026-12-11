import * as SecureStore from 'expo-secure-store';
import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';

import { buildGatewaySigningMessage } from '@/integrations/api/gatewayProtocol';
import { createDeviceGatewaySession } from '@/storage/gateway-device-session';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
}));
jest.mock('expo-crypto', () => ({ getRandomBytes: (size: number) => new Uint8Array(size).fill(9) }));

const storage = new Map<string, string>();
const owner = 'So11111111111111111111111111111111111111112';
const gatewayMessage = buildGatewaySigningMessage({
  bodyHash: '0'.repeat(64),
  idempotencyKey: '',
  network: 'mainnet',
  nonce: 'deterministic-test-nonce',
  operation: 'rpc.getBalance',
  timestamp: '1796803200000',
});

beforeEach(() => {
  storage.clear();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => storage.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { storage.set(key, value); });
});

it('keeps the existing MWA request identity and isolates the Privy credential', async () => {
  const originalSeed = new Uint8Array(32).fill(7);
  storage.set('perpal.mwa.gateway.v1', base64.encode(originalSeed));
  const originalKey = hmac(sha256, originalSeed, new TextEncoder().encode(`perpal:mwa:mainnet:${owner}`));
  const mobile = await createDeviceGatewaySession(owner, 'mwa');
  const privy = await createDeviceGatewaySession(owner, 'privy');

  expect(mobile.signer.publicKey).toEqual(ed25519.getPublicKey(originalKey));
  expect(privy.signer.publicKey).not.toEqual(mobile.signer.publicKey);
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  mobile.dispose();
  privy.dispose();
});

it('shares first-time initialization and rejects transaction messages and disposed signers', async () => {
  const [first, second] = await Promise.all([
    createDeviceGatewaySession(owner, 'privy'),
    createDeviceGatewaySession(owner, 'privy'),
  ]);
  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect(first.signer.publicKey).toEqual(second.signer.publicKey);
  const signature = await first.signer.sign(gatewayMessage);
  expect(ed25519.verify(signature, gatewayMessage, first.signer.publicKey)).toBe(true);
  await expect(first.signer.sign(new Uint8Array(128))).rejects.toThrow('Wallet access unavailable.');
  first.dispose();
  await expect(first.signer.sign(gatewayMessage)).rejects.toThrow('Wallet access unavailable.');
  await expect(second.signer.sign(gatewayMessage)).resolves.toEqual(signature);
  second.dispose();
});
