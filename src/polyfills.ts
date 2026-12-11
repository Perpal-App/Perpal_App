/**
 * Cryptographic and encoding polyfills.
 *
 * Evaluate this module in order before mounting the router or importing
 * Privy and Solana.
 *
 * - `fast-text-encoding`      TextEncoder / TextDecoder (required by Privy)
 * - `react-native-get-random-values`  crypto.getRandomValues (required by Privy
 *                             and by the audited key-derivation libraries)
 * - `@ethersproject/shims`    misc runtime shims required by Privy's peer set
 * - `expo-crypto`             native WebCrypto digest
 * - `buffer`                  required by the Solana SDK transaction models
 */
import 'fast-text-encoding';
import 'react-native-get-random-values';
import '@ethersproject/shims';
import { Buffer } from 'buffer';
import * as ExpoCrypto from 'expo-crypto';

const globals = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
globals.Buffer ??= Buffer;

// Hermes can drop Buffer's prototype from subarray views. Anchor decoders then
// receive a Uint8Array without readUIntLE, so repair only the affected runtime.
const bufferView = Buffer.alloc(1).subarray(0, 1);
if (!('readUIntLE' in bufferView) || typeof bufferView.readUIntLE !== 'function') {
  const subarray = Buffer.prototype.subarray;

  Buffer.prototype.subarray = function bufferSubarray(
    start?: number,
    end?: number,
  ) {
    const view = subarray.call(this, start, end);
    Object.setPrototypeOf(view, Buffer.prototype);
    return view;
  };
}

if (typeof globalThis.crypto?.getRandomValues !== 'function') {
  // Fail loudly at startup rather than producing weak key material later.
  throw new Error('polyfills: crypto.getRandomValues is unavailable');
}

if (typeof globalThis.crypto.subtle?.digest !== 'function') {
  Object.defineProperty(globalThis.crypto, 'subtle', {
    configurable: true,
    value: {
      digest: (algorithm: AlgorithmIdentifier, data: BufferSource) =>
        ExpoCrypto.digest(
          (typeof algorithm === 'string'
            ? algorithm
            : algorithm.name) as ExpoCrypto.CryptoDigestAlgorithm,
          toNativeBytes(data),
        ),
    },
  });
}

function toNativeBytes(data: BufferSource): Uint8Array<ArrayBuffer> {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);

  const nativeBytes = new Uint8Array(bytes.byteLength);
  nativeBytes.set(bytes);
  return nativeBytes;
}
