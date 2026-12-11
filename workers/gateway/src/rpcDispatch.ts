import { base58, base64 } from '@scure/base';

import { readBoundedText } from './http';
import { AllProvidersUnavailableError, type ProviderEndpoint, type ProviderRouter } from './providerRouter';
import { classifyMethod, isHedgeable, type MethodClass } from './rpcAllowlist';
import type { JsonRpcRequest } from './rpcValidation';

const JSON_HEADERS = { 'content-type': 'application/json' } as const;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const BATCH_RECHECK_MS = 5 * 60_000;
const batchRejectedUntil = new WeakMap<ProviderEndpoint, number>();
const RETRYABLE_RPC_ERRORS = new Set([-32603, -32004, -32005, -32007, -32009, -32014, -32016, 429]);

type RpcResult = { readonly result?: unknown; readonly error?: { readonly code: number; readonly data?: unknown } };
type Reply = { readonly body: string; readonly payload: unknown; readonly status: number };
type ProviderReply = {
  readonly provider: ProviderEndpoint;
  readonly entries: readonly unknown[];
  readonly body: string;
  readonly failed: boolean;
  readonly payload: RpcResult | readonly RpcResult[];
};

export type DispatchResult = {
  readonly response: Response;
  readonly provider: ProviderEndpoint;
  readonly routing: 'broadcast' | 'failover' | 'hedged' | 'single';
  readonly writeOutcome?: 'accepted' | 'rejected';
};

class RetryableReply extends Error {
  constructor(readonly reply: ProviderReply) { super('Provider returned a retryable RPC error.'); }
}

async function forward(endpoint: ProviderEndpoint, body: string, signal: AbortSignal): Promise<Reply> {
  signal.throwIfAborted();
  const response = await fetch(endpoint.url, { method: 'POST', headers: JSON_HEADERS, body, signal });
  if (response.body === null && !response.ok) return { body: '', payload: null, status: response.status };
  const read = await readBoundedText(response, MAX_RESPONSE_BYTES, signal);
  if (!read.ok) throw new Error('Provider response exceeded its limit or was empty.');
  let payload: unknown = null;
  try { payload = JSON.parse(read.body) as unknown; } catch { /* Non-JSON batch rejections can trigger fallback. */ }
  return { body: read.body, payload, status: response.status };
}

function idKey(id: JsonRpcRequest['id']): string { return `${typeof id}:${String(id)}`; }

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function rpcResult(value: unknown, request: JsonRpcRequest): RpcResult | null {
  const row = object(value);
  if (row === null || row.jsonrpc !== '2.0' || row.id !== request.id) return null;
  if ('result' in row && !('error' in row)) return { result: row.result };
  const error = object(row.error);
  if ('result' in row || error === null || typeof error.code !== 'number' || !Number.isSafeInteger(error.code)) return null;
  return { error: { code: error.code, data: error.data } };
}

function orderBatch(value: unknown, requests: readonly JsonRpcRequest[]): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length !== requests.length) return null;
  const byId = new Map<string, unknown>();
  for (const item of value) {
    const id = object(item)?.id;
    if (id !== null && typeof id !== 'number' && typeof id !== 'string') return null;
    const key = idKey(id);
    if (byId.has(key)) return null;
    byId.set(key, item);
  }
  const ordered = requests.map((request) => byId.get(idKey(request.id)));
  return ordered.every((item, index) => rpcResult(item, requests[index]!) !== null) ? ordered : null;
}

function retryable(result: RpcResult): boolean {
  return result.error !== undefined && RETRYABLE_RPC_ERRORS.has(result.error.code);
}

function isBatchUnsupported(reply: Reply): boolean {
  if (reply.status === 405 || reply.status === 415) return true;
  if (reply.status === 400 && reply.payload === null) return true;
  return object(object(reply.payload)?.error)?.code === -32600;
}

function successfulHttp(status: number): boolean { return status >= 200 && status < 300; }

async function attempt(
  router: ProviderRouter, endpoint: ProviderEndpoint, body: string, requests: readonly JsonRpcRequest[],
  signal: AbortSignal, isBatch: boolean, cancelled?: AbortSignal, signature?: string,
): Promise<ProviderReply> {
  signal.throwIfAborted();
  const started = performance.now();
  router.beginAttempt(endpoint.id);
  try {
    let reply: ProviderReply;
    if (isBatch) {
      let ordered: readonly unknown[] | null = null;
      if ((batchRejectedUntil.get(endpoint) ?? 0) <= Date.now()) {
        const batch = await forward(endpoint, body, signal);
        ordered = successfulHttp(batch.status) ? orderBatch(batch.payload, requests) : null;
        if (ordered === null) {
          const unsupported = isBatchUnsupported(batch);
          if (!unsupported && !successfulHttp(batch.status)) throw new Error('Provider returned an invalid RPC batch.');
          if (unsupported) batchRejectedUntil.set(endpoint, Date.now() + BATCH_RECHECK_MS);
        }
      }
      ordered ??= await Promise.all(requests.map(async (request) => {
        const item = await forward(endpoint, JSON.stringify(request), signal);
        if (!successfulHttp(item.status) || rpcResult(item.payload, request) === null) {
          throw new Error('Provider returned an invalid RPC result.');
        }
        return item.payload;
      }));
      const payload = ordered.map((item, index) => rpcResult(item, requests[index]!)!);
      reply = { provider: endpoint, body: JSON.stringify(ordered), entries: ordered, payload, failed: payload.some(retryable) };
    } else {
      const raw = await forward(endpoint, body, signal);
      const payload = successfulHttp(raw.status) ? rpcResult(raw.payload, requests[0]!) : null;
      if (payload === null) throw new Error('Provider returned an invalid RPC result.');
      if (signature !== undefined && 'result' in payload && payload.result !== signature) {
        throw new Error('Provider did not acknowledge the expected signature.');
      }
      reply = { provider: endpoint, body: raw.body, entries: [raw.payload], payload, failed: retryable(payload) };
    }
    if (reply.failed) throw new RetryableReply(reply);
    router.recordSuccess(endpoint.id, performance.now() - started);
    return reply;
  } catch (cause) {
    if (cancelled?.aborted) router.cancelAttempt(endpoint.id);
    else router.recordFailure(endpoint.id);
    throw cause;
  }
}

/** Solana identifies a signed wire transaction by its first 64-byte signature. */
function expectedSignature(request: JsonRpcRequest): string | null {
  const params = request.params;
  if (!Array.isArray(params) || typeof params[0] !== 'string' || params[0].length > 2_048) return null;
  try {
    const encoding = object(params[1])?.encoding;
    const bytes = (encoding === 'base64' ? base64 : base58).decode(params[0]);
    const count = bytes[0] ?? 0;
    if (count === 0 || count > 19 || bytes.length <= 1 + count * 64) return null;
    const signature = bytes.subarray(1, 65);
    return signature.some((byte) => byte !== 0) ? base58.encode(signature) : null;
  } catch {
    return null;
  }
}

function responseFor(reply: Pick<ProviderReply, 'body' | 'provider'>, routing: DispatchResult['routing']): DispatchResult {
  return { response: new Response(reply.body, { headers: JSON_HEADERS }), provider: reply.provider, routing };
}

function isUnsignedSwapSimulation(requests: readonly JsonRpcRequest[]): boolean {
  const request = requests[0];
  const params = request?.params;
  if (requests.length !== 1 || request?.method !== 'simulateTransaction' || !Array.isArray(params)) return false;
  const options = object(params[1]);
  return options?.sigVerify === false && options.replaceRecentBlockhash === true && options.accounts === undefined;
}

function deterministicRejection(payload: RpcResult): string | null {
  if (payload.error?.code === -32602) return '-32602';
  const error = object(payload.error?.data)?.err;
  const instructionError = object(error)?.InstructionError;
  return payload.error?.code === -32002 && (typeof error === 'string' && error === 'InsufficientFundsForFee' ||
    Array.isArray(instructionError)) ? JSON.stringify(error) : null;
}

async function broadcast(
  router: ProviderRouter, request: JsonRpcRequest, body: string, deadline: AbortSignal,
): Promise<DispatchResult> {
  const signature = expectedSignature(request);
  const endpoints = router.availableEndpoints();
  if (signature === null) {
    const provider = endpoints[0];
    if (provider === undefined) throw new AllProvidersUnavailableError();
    return {
      ...responseFor({ provider, body: JSON.stringify({
        jsonrpc: '2.0', id: request.id, error: { code: -32602, message: 'Invalid signed transaction.' },
      }) }, 'broadcast'), writeOutcome: 'rejected',
    };
  }
  const rejected: { reply: ProviderReply; fingerprint: string }[] = [];
  try {
    const accepted = await Promise.any(endpoints.map(async (endpoint) => {
      const reply = await attempt(router, endpoint, body, [request], deadline, false, undefined, signature);
      const payload = reply.payload as RpcResult;
      if (payload.result === signature) return reply;
      const fingerprint = deterministicRejection(payload);
      if (fingerprint !== null) rejected.push({ reply, fingerprint });
      throw new Error('Provider did not acknowledge the expected signature.');
    }));
    return { ...responseFor(accepted, 'broadcast'), writeOutcome: 'accepted' };
  } catch {
    const first = rejected[0];
    if (first !== undefined && rejected.length === endpoints.length &&
        rejected.every(({ fingerprint }) => fingerprint === first.fingerprint)) {
      return { ...responseFor(first.reply, 'broadcast'), writeOutcome: 'rejected' };
    }
    throw new AllProvidersUnavailableError();
  }
}

type ReadResult = {
  readonly reply: ProviderReply;
  readonly routing: DispatchResult['routing'];
};

async function dispatchRead(
  router: ProviderRouter, body: string, methodClass: MethodClass, requests: readonly JsonRpcRequest[],
  isBatch: boolean, deadline: AbortSignal, caller?: AbortSignal,
): Promise<ReadResult> {
  const primary = methodClass === 'helius-read' ? router.endpoint('helius') : router.primary();
  if (primary === null) throw new AllProvidersUnavailableError();
  const secondary = methodClass === 'helius-read' ? null : router.hedgeTarget(primary.id);
  const cancelled = new AbortController();
  const neutralAbort = caller === undefined ? cancelled.signal : AbortSignal.any([caller, cancelled.signal]);
  const signal = AbortSignal.any([deadline, neutralAbort]);
  // The interactive unsigned preview has no submission side effects. Keep the
  // slower failover for general heavy reads and simulations that return accounts.
  const hedged = secondary !== null && (isHedgeable(methodClass) || isUnsignedSwapSimulation(requests));
  const primarySignal = secondary !== null && !hedged
    ? AbortSignal.any([signal, AbortSignal.timeout(Math.ceil(router.options.timeoutMs * 0.75))]) : signal;
  let partial: ProviderReply | undefined;
  const run = (endpoint: ProviderEndpoint, attemptSignal: AbortSignal) =>
    attempt(router, endpoint, body, requests, attemptSignal, isBatch, neutralAbort).catch((cause: unknown) => {
      if (cause instanceof RetryableReply) partial ??= cause.reply;
      throw cause;
    });
  const initial = run(primary, primarySignal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (secondary === null) return { reply: await initial, routing: 'single' };
    if (!hedged) {
      try { return { reply: await initial, routing: 'single' }; }
      catch { return { reply: await run(secondary, signal), routing: 'failover' }; }
    }
    let backup: Promise<ProviderReply> | undefined;
    const start = () => backup ??= run(secondary, signal);
    const first: Promise<ReadResult> = initial.then((reply) => ({ reply, routing: 'single' } as const),
      () => start().then((reply) => ({ reply, routing: 'failover' } as const)));
    const second = new Promise<ReadResult>((resolve, reject) => {
      timer = setTimeout(() => void start().then((reply) => resolve({ reply, routing: 'hedged' }), reject),
        router.options.hedgeAfterMs);
    });
    return await Promise.any([first, second]);
  } catch (cause) {
    caller?.throwIfAborted();
    if (partial !== undefined) return { reply: partial, routing: partial.provider.id === primary.id ? 'single' : 'failover' };
    throw cause;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    cancelled.abort();
  }
}

export async function dispatchRpc(
  router: ProviderRouter, body: string, methodClass: MethodClass, batchRequests?: readonly JsonRpcRequest[],
  caller?: AbortSignal,
): Promise<DispatchResult> {
  const budget = AbortSignal.timeout(router.options.timeoutMs);
  if (methodClass === 'write') return broadcast(router, JSON.parse(body) as JsonRpcRequest, body, budget);
  const deadline = caller === undefined ? budget : AbortSignal.any([caller, budget]);
  const requests = batchRequests ?? [JSON.parse(body) as JsonRpcRequest];
  // A provider-only or expensive method must not determine routing for unrelated reads in its batch.
  const groups = new Map<MethodClass, JsonRpcRequest[]>();
  for (const request of requests) {
    const kind = classifyMethod(request.method) ?? methodClass;
    const group = groups.get(kind);
    if (group === undefined) groups.set(kind, [request]);
    else group.push(request);
  }
  if (batchRequests === undefined || groups.size === 1) {
    const { reply, routing } = await dispatchRead(router, body, methodClass, requests, batchRequests !== undefined, deadline, caller);
    return responseFor(reply, routing);
  }
  const results = await Promise.all([...groups].map(async ([kind, batch]) => {
    try {
      const grouped = batch.length > 1;
      const result = await dispatchRead(router, JSON.stringify(grouped ? batch : batch[0]), kind, batch, grouped, deadline, caller);
      return { result, entries: result.reply.entries };
    } catch {
      caller?.throwIfAborted();
      return { result: null, entries: batch.map(({ id }) => ({
        id, jsonrpc: '2.0', error: { code: -32005, message: 'RPC provider group unavailable.' },
      })) };
    }
  }));
  const first = results.find(({ result }) => result !== null)?.result;
  if (first == null) throw new AllProvidersUnavailableError();
  const ordered = orderBatch(results.flatMap(({ entries }) => entries), requests);
  if (ordered === null) throw new Error('Could not assemble the RPC batch.');
  return responseFor({ provider: first.reply.provider, body: JSON.stringify(ordered) }, first.routing);
}
