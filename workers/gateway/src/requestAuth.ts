import {
  buildGatewaySigningMessage,
  gatewayHeaders,
  hexToBytes,
  isValidGatewayNonce,
} from '../../../src/integrations/api/gatewayProtocol';

import type { ResolvedCluster, WorkerEnv } from './env';
import type { RequestState } from './requestState';
import { isIdempotencyKey, type IdempotencyStart } from './idempotency';

const AUTH_WINDOW_MS = 60_000;
const NONCE_TTL_SECONDS = 120;

type AuthenticationFailure = {
  readonly ok: false;
  readonly code:
    | 'auth_expired'
    | 'auth_invalid'
    | 'auth_missing'
    | 'request_cancelled'
    | 'rate_limited'
    | 'replay_detected'
    | 'state_unavailable';
  readonly status: number;
};

export type AuthenticationResult =
  | {
      readonly ok: true;
      readonly bodyHash: string;
      readonly actorHash: string;
      readonly state: RequestState;
      readonly idempotency?: IdempotencyStart;
    }
  | AuthenticationFailure;

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );

  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function authenticateRequest({
  body,
  cluster,
  nowMs,
  operation,
  request,
  security,
  signal,
  timings,
  idempotent,
}: {
  readonly body: string;
  readonly cluster: ResolvedCluster;
  readonly nowMs: number;
  readonly operation: string;
  readonly request: Request;
  readonly signal?: AbortSignal;
  readonly timings?: Record<string, number>;
  readonly idempotent?: true;
  readonly security: {
    readonly state: NonNullable<WorkerEnv['REQUEST_STATE']>;
    readonly rateLimiter: NonNullable<WorkerEnv['RATE_LIMITER']>;
    readonly globalRateLimiter: NonNullable<WorkerEnv['GLOBAL_RATE_LIMITER']>;
  };
}): Promise<AuthenticationResult> {
  const signatureStarted = performance.now();
  const network = request.headers.get(gatewayHeaders.network);
  const nonce = request.headers.get(gatewayHeaders.nonce);
  const publicKeyHex = request.headers.get(gatewayHeaders.publicKey);
  const signatureHex = request.headers.get(gatewayHeaders.signature);
  const timestamp = request.headers.get(gatewayHeaders.timestamp);

  if (
    network === null ||
    nonce === null ||
    publicKeyHex === null ||
    signatureHex === null ||
    timestamp === null
  ) {
    return { ok: false, code: 'auth_missing', status: 401 };
  }

  const timestampMs = Number(timestamp);
  const publicKeyBytes = hexToBytes(publicKeyHex, 32);
  const signatureBytes = hexToBytes(signatureHex, 64);

  if (
    network !== cluster ||
    !Number.isSafeInteger(timestampMs) ||
    !isValidGatewayNonce(nonce) ||
    publicKeyBytes === null ||
    signatureBytes === null ||
    operation.length === 0 ||
    operation.length > 96
  ) {
    return { ok: false, code: 'auth_invalid', status: 401 };
  }

  if (Math.abs(nowMs - timestampMs) > AUTH_WINDOW_MS) {
    return { ok: false, code: 'auth_expired', status: 401 };
  }

  let bodyHash: string;
  let actorHash: string;
  let nonceHash: string;
  let importedKey: CryptoKey;
  let writeKeyHash: string | null;
  const writeKey = request.headers.get(gatewayHeaders.idempotencyKey);
  try {
    // These four operations are independent. Running them together removes three serial WebCrypto
    // barriers from every authenticated request without caching wallet keys across requests.
    [bodyHash, actorHash, nonceHash, importedKey, writeKeyHash] = await Promise.all([
      sha256Hex(body),
      sha256Hex(publicKeyHex),
      sha256Hex(nonce),
      crypto.subtle.importKey(
        'raw',
        new Uint8Array(publicKeyBytes),
        { name: 'Ed25519' },
        false,
        ['verify'],
      ),
      idempotent && isIdempotencyKey(writeKey) ? sha256Hex(writeKey) : null,
    ]);
  } catch {
    return { ok: false, code: 'auth_invalid', status: 401 };
  }

  const signingMessage = buildGatewaySigningMessage({
    bodyHash,
    idempotencyKey: writeKey ?? '',
    network: cluster,
    nonce,
    operation,
    timestamp,
  });

  try {
    const valid = await crypto.subtle.verify(
      { name: 'Ed25519' },
      importedKey,
      new Uint8Array(signatureBytes),
      new Uint8Array(signingMessage),
    );

    if (!valid) {
      return { ok: false, code: 'auth_invalid', status: 401 };
    }
  } catch {
    return { ok: false, code: 'auth_invalid', status: 401 };
  }

  if (timings !== undefined) timings['auth-signature'] = performance.now() - signatureStarted;
  if (signal?.aborted) return { ok: false, code: 'request_cancelled', status: 499 };
  try {
    const route = new URL(request.url).pathname;
    const limitsStarted = performance.now();
    const [actorLimit, globalLimit] = await Promise.all([
      security.rateLimiter.limit({ key: `${cluster}:${actorHash}:${route}` }),
      security.globalRateLimiter.limit({ key: `${cluster}:${route}` }),
    ]);
    if (timings !== undefined) timings['auth-limits'] = performance.now() - limitsStarted;
    if (signal?.aborted) return { ok: false, code: 'request_cancelled', status: 499 };
    if (!actorLimit.success || !globalLimit.success) {
      return { ok: false, code: 'rate_limited', status: 429 };
    }

    const nonceStarted = performance.now();
    const state = security.state.getByName(`${cluster}:${actorHash}`);
    const nonceKey = `nonce:${nonceHash}`;
    const idempotency = writeKeyHash === null ? undefined : await state.authorizeWrite({
      nonceKey, nonceTtlSeconds: NONCE_TTL_SECONDS, bodyHash, storageKey: `idempotency:${writeKeyHash}`,
    });
    const fresh = idempotency === undefined ? await state.reserve(nonceKey, '1', NONCE_TTL_SECONDS) : idempotency !== null;
    if (timings !== undefined) timings[writeKeyHash === null ? 'auth-nonce' : 'auth-write-state'] = performance.now() - nonceStarted;

    return fresh
      ? {
          ok: true,
          bodyHash,
          actorHash,
          state,
          ...(idempotent ? { idempotency: idempotency ?? { status: 'invalid-key' } } : {}),
        }
      : { ok: false, code: 'replay_detected', status: 409 };
  } catch {
    return { ok: false, code: 'state_unavailable', status: 503 };
  }
}
