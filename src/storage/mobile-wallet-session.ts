import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { GATEWAY_AUTH_VERSION } from '@/integrations/api/gatewayProtocol';
import { parseWalletGrant, type MobileWalletGrant } from '@/integrations/mwa/mobileWalletGrant';

const GRANT_KEY = 'perpal.mwa.grant.v1';
const DEVICE_KEY = 'perpal.mwa.gateway.v1';
const gatewayPrefix = new TextEncoder().encode(`${GATEWAY_AUTH_VERSION}\n`);

export async function readMobileWalletGrant(): Promise<MobileWalletGrant | null> {
  const stored = await SecureStore.getItemAsync(GRANT_KEY);
  return stored === null ? null : parseWalletGrant(JSON.parse(stored));
}

export function saveMobileWalletGrant(grant: MobileWalletGrant): Promise<void> {
  return SecureStore.setItemAsync(GRANT_KEY, JSON.stringify(grant));
}

export function clearMobileWalletGrant(): Promise<void> {
  return SecureStore.deleteItemAsync(GRANT_KEY);
}

/** A device credential for API requests, isolated from the wallet that holds and signs for funds. */
export async function createMobileWalletGatewaySession(address: string): Promise<{
  readonly signer: GatewayRequestSigner;
  dispose(): void;
}> {
  const stored = await SecureStore.getItemAsync(DEVICE_KEY);
  const deviceKey = stored === null ? Crypto.getRandomBytes(32) : base64.decode(stored);
  let key: Uint8Array;
  try {
    if (deviceKey.length !== 32) throw new Error('Wallet access unavailable.');
    if (stored === null) await SecureStore.setItemAsync(DEVICE_KEY, base64.encode(deviceKey));
    key = hmac(sha256, deviceKey, new TextEncoder().encode(`perpal:mwa:mainnet:${address}`));
  } finally {
    deviceKey.fill(0);
  }

  let active = true;
  return {
    signer: {
      publicKey: ed25519.getPublicKey(key),
      sign: async (message) => {
        if (!active || !gatewayPrefix.every((byte, index) => message[index] === byte)) {
          throw new Error('Wallet access unavailable.');
        }
        return ed25519.sign(message, key);
      },
    },
    dispose: () => {
      active = false;
      key.fill(0);
    },
  };
}
