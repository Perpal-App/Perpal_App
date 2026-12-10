import * as Crypto from 'expo-crypto';

import type { SolanaCluster } from '@/config/appConfig';
import {
  buildGatewaySigningMessage,
  bytesToHex,
  gatewayHeaders,
} from '@/integrations/api/gatewayProtocol';

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_RETRY_AFTER_MS = 120_000;

export type GatewayRequestSigner = {
  /** Raw 32-byte ed25519 public key for the trading wallet. */
  readonly publicKey: Uint8Array;
  readonly sign: (message: Uint8Array) => Promise<Uint8Array>;
};

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly retryAfterMs: number | null = null,
    readonly traceId: string | null = null,
    readonly serverTiming: string | null = null,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

type SignedGatewayRequest = {
  readonly body: unknown;
  readonly cluster: SolanaCluster;
  readonly operation: string;
  readonly signer: GatewayRequestSigner;
  readonly url: string;
  readonly idempotencyKey?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly traceId?: string;
};

type GatewayHeaderRequest = {
  readonly body: string;
  readonly cluster: SolanaCluster;
  readonly operation: string;
  readonly signer: GatewayRequestSigner;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
};

/** Signs an already-serialized body without changing the bytes sent on the wire. */
async function createGatewayRequestHeaders({
  body,
  cluster,
  operation,
  signer,
  idempotencyKey,
  signal,
}: GatewayHeaderRequest): Promise<Record<string, string>> {
  if (signer.publicKey.length !== 32) {
    throw new GatewayError('Trading signer is unavailable.', 0, 'signer_invalid');
  }

  const bodyHash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    body,
  );
  assertRequestActive(signal);
  const timestamp = Date.now().toString();
  const nonce = Crypto.randomUUID();
  const signature = await signer.sign(
    buildGatewaySigningMessage({
      bodyHash,
      idempotencyKey: idempotencyKey ?? '',
      network: cluster,
      nonce,
      operation,
      timestamp,
    }),
  );

  if (signature.length !== 64) {
    throw new GatewayError('Trading signature is invalid.', 0, 'signature_invalid');
  }

  return {
    'content-type': 'application/json',
    [gatewayHeaders.network]: cluster,
    [gatewayHeaders.nonce]: nonce,
    [gatewayHeaders.publicKey]: bytesToHex(signer.publicKey),
    [gatewayHeaders.signature]: bytesToHex(signature),
    [gatewayHeaders.timestamp]: timestamp,
    ...(idempotencyKey
      ? { [gatewayHeaders.idempotencyKey]: idempotencyKey }
      : {}),
  };
}

/**
 * Sends one signed, abortable request to the gateway.
 *
 * The caller supplies T's session-scoped signer; this module never reads or
 * persists the key. Retries belong to the operation owner because writes require
 * the same explicit idempotency key and signed transaction bytes.
 */
export async function postSignedGatewayRequest<T>({
  body: bodyValue,
  cluster,
  operation,
  signer,
  url,
  idempotencyKey,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
  traceId,
}: SignedGatewayRequest): Promise<T> {
  assertRequestActive(signal);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const interrupted = () => signal?.aborted
    ? new GatewayError('Gateway request cancelled.', 0, 'request_cancelled')
    : new GatewayError('Gateway request timed out.', 0, 'request_timeout');
  let stopWaitingForHeaders: (() => void) | undefined;

  try {
    const body = JSON.stringify(bodyValue);
    const remaining = new Promise<never>((_, reject) => {
      stopWaitingForHeaders = () => reject(interrupted());
      controller.signal.addEventListener('abort', stopWaitingForHeaders, { once: true });
    });
    const headers = await Promise.race([createGatewayRequestHeaders({
      body, cluster, operation, signer, signal: controller.signal,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    }), remaining]);
    if (controller.signal.aborted) throw interrupted();
    const response = await fetch(url, {
      method: 'POST',
      headers: traceId === undefined ? headers : { ...headers, [gatewayHeaders.clientTraceId]: traceId },
      body,
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string } }
      | T
      | null;
    if (controller.signal.aborted) throw interrupted();

    if (!response.ok) {
      const error = payload as { error?: { code?: string; message?: string } } | null;
      throw new GatewayError(
        error?.error?.message ?? 'Gateway request failed.',
        response.status,
        error?.error?.code ?? 'gateway_error',
        response.status === 429 ? readRetryAfterMs(response.headers.get('retry-after')) : null,
        response.headers.get('x-perpal-trace-id'),
        response.headers.get('server-timing'),
      );
    }

    return payload as T;
  } catch (cause) {
    if (controller.signal.aborted) throw interrupted();
    if (cause instanceof GatewayError) throw cause;

    throw new GatewayError(
      cause instanceof Error && cause.name === 'AbortError'
        ? 'Gateway request timed out.'
        : 'Gateway is unreachable.',
      0,
      cause instanceof Error && cause.name === 'AbortError'
        ? 'request_timeout'
        : 'network_error',
    );
  } finally {
    clearTimeout(timeout);
    if (stopWaitingForHeaders !== undefined) controller.signal.removeEventListener('abort', stopWaitingForHeaders);
    signal?.removeEventListener('abort', abort);
  }
}

function readRetryAfterMs(header: string | null): number | null {
  if (header === null) return null;
  const value = header.trim();
  const delayMs = /^\d+$/u.test(value) ? Number(value) * 1_000 : Date.parse(value) - Date.now();
  return Number.isFinite(delayMs) && delayMs > 0 ? Math.min(delayMs, MAX_RETRY_AFTER_MS) : null;
}

function assertRequestActive(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new GatewayError('Gateway request cancelled.', 0, 'request_cancelled');
}
