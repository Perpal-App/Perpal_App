import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { privateIdentifier } from '@/storage/privateIdentifier';

function storageKey(owner: string, program: string) {
  return 'perpal.phoenix-position.v1.' + privateIdentifier('phoenix-position', `mainnet:${program}:${owner}`);
}

async function readSeed(owner: string, program: string, create: boolean) {
  const key = storageKey(owner, program);
  const stored = await SecureStore.getItemAsync(key);
  if (stored === null && !create) return null;
  const bytes = stored === null ? Crypto.getRandomBytes(32) : base64.decode(stored);
  if (bytes.length !== 32) {
    bytes.fill(0);
    throw new Error('Trading key unavailable.');
  }
  if (stored === null) {
    try {
      await SecureStore.setItemAsync(key, base64.encode(bytes), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    } catch (cause) {
      bytes.fill(0);
      throw cause;
    }
  }
  return bytes;
}

export async function readPhoenixPositionKey(owner: string, program: string, create = false): Promise<string | null> {
  const seed = await readSeed(owner, program, create);
  if (seed === null) return null;
  try {
    return base58.encode(ed25519.getPublicKey(seed));
  } finally {
    seed.fill(0);
  }
}

export async function signWithPhoenixPositionKey(owner: string, program: string, delegate: string, message: Uint8Array) {
  const seed = await readSeed(owner, program, false);
  if (seed === null) throw new Error('Trading key unavailable.');
  try {
    if (base58.encode(ed25519.getPublicKey(seed)) !== delegate) throw new Error('Trading key changed.');
    return ed25519.sign(message, seed);
  } finally {
    seed.fill(0);
  }
}
