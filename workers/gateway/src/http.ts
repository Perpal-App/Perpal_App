import { gatewayHeaders } from '../../../src/integrations/api/gatewayProtocol';

const ALLOWED_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  gatewayHeaders.idempotencyKey,
  gatewayHeaders.network,
  gatewayHeaders.nonce,
  gatewayHeaders.publicKey,
  gatewayHeaders.signature,
  gatewayHeaders.timestamp,
  gatewayHeaders.clientTraceId,
].join(', ');

export type BodyReadResult =
  | { readonly ok: true; readonly body: string; readonly payload: unknown }
  | {
      readonly ok: false;
      readonly code: 'invalid_content_type' | 'invalid_json' | 'payload_too_large';
      readonly status: 400 | 413 | 415;
    };

export function corsHeaders(request: Request, allowedOrigins: readonly string[]) {
  const origin = request.headers.get('origin');
  const headers: Record<string, string> = { vary: 'Origin' };

  if (origin !== null && allowedOrigins.includes(origin)) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['access-control-allow-headers'] = ALLOWED_REQUEST_HEADERS;
    headers['access-control-expose-headers'] = 'server-timing, x-perpal-trace-id';
    headers['access-control-max-age'] = '86400';
  }

  return headers;
}

export function isOriginAllowed(
  request: Request,
  allowedOrigins: readonly string[],
): boolean {
  const origin = request.headers.get('origin');

  // Native Android requests do not carry a browser Origin header.
  return origin === null || allowedOrigins.includes(origin);
}

export async function readJsonBody(
  request: Pick<Request, 'body' | 'headers'>,
  maxBytes: number,
): Promise<BodyReadResult> {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim();

  if (contentType !== 'application/json') {
    return { ok: false, code: 'invalid_content_type', status: 415 };
  }

  const read = await readBoundedText(request, maxBytes);
  if (!read.ok) return read;
  try {
    return { ok: true, body: read.body, payload: JSON.parse(read.body) as unknown };
  } catch {
    return { ok: false, code: 'invalid_json', status: 400 };
  }
}

export async function readBoundedText(
  request: Pick<Request, 'body' | 'headers'>,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<{ readonly ok: true; readonly body: string } | Extract<BodyReadResult, { ok: false }>> {
  signal?.throwIfAborted();
  const declaredLength = Number(request.headers.get('content-length'));

  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    void request.body?.cancel().catch(() => undefined);
    return { ok: false, code: 'payload_too_large', status: 413 };
  }

  if (request.body === null) {
    return { ok: false, code: 'invalid_json', status: 400 };
  }

  const reader = request.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  const chunks: string[] = [];
  const decoder = new TextDecoder();
  let byteLength = 0;

  try {
    while (true) {
      const part = await reader.read();
      signal?.throwIfAborted();
      if (part.done) break;
      byteLength += part.value.byteLength;
      if (byteLength > maxBytes) {
        cancel();
        return { ok: false, code: 'payload_too_large', status: 413 };
      }
      chunks.push(decoder.decode(part.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return { ok: true, body: chunks.join('') };
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

export function serverTiming(timings: Readonly<Record<string, number>>): string {
  return Object.entries(timings)
    .map(([name, duration]) => `${name};dur=${Math.max(0, duration).toFixed(1)}`)
    .join(', ');
}
