import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { GATEWAY_AUTH_VERSION } from '@/integrations/api/gatewayProtocol';

type WalletProvider = 'mwa' | 'privy';
const gatewayPrefix = new TextEncoder().encode(`${GATEWAY_AUTH_VERSION}\n`);
const initializations = new Map<WalletProvider, Promise<string>>();

function deviceSeed(provider: WalletProvider): Promise<string> {
  const pending = initializations.get(provider);
  if (pending !== undefined) return pending;
  const storageKey = `perpal.${provider}.gateway.v1`;
  const task = SecureStore.getItemAsync(storageKey).then(async (stored) => {
    if (stored !== null) return stored;
    const seed = Crypto.getRandomBytes(32);
    try {
      const encoded = base64.encode(seed);
      await SecureStore.setItemAsync(storageKey, encoded);
      return encoded;
    } finally {
      seed.fill(0);
    }
  }).finally(() => { initializations.delete(provider); });
  initializations.set(provider, task);
  return task;
}

export function restrictToGatewayMessages(signer: GatewayRequestSigner): GatewayRequestSigner {
  return {
    publicKey: signer.publicKey,
    sign: async (message) => {
      if (!gatewayPrefix.every((byte, index) => message[index] === byte)) {
        throw new Error('Wallet access unavailable.');
      }
      return signer.sign(message);
    },
  };
}

/** Device credential scoped to a wallet and provider. It only signs gateway requests. */
export async function createDeviceGatewaySession(address: string, provider: WalletProvider) {
  const deviceKey = base64.decode(await deviceSeed(provider));
  let key: Uint8Array;
  try {
    if (deviceKey.length !== 32) throw new Error('Wallet access unavailable.');
    key = hmac(sha256, deviceKey, new TextEncoder().encode(`perpal:${provider}:mainnet:${address}`));
  } finally {
    deviceKey.fill(0);
  }

  let active = true;
  return {
    signer: restrictToGatewayMessages({
      publicKey: ed25519.getPublicKey(key),
      sign: async (message) => {
        if (!active) throw new Error('Wallet access unavailable.');
        return ed25519.sign(message, key);
      },
    }),
    dispose: () => {
      active = false;
      key.fill(0);
    },
  };
}
