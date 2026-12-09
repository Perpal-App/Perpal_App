import { alertObject, PRICE_ALERT_CHANNEL, PRICE_ALERT_PUSH_TYPE } from '../../../src/integrations/price-alerts/protocol';
import type { WorkerEnv } from './env';
import { readJsonBody } from './http';

type PushJob = { readonly alertId: string; readonly token: string; readonly title: string; readonly body: string };
type PushStatus = { readonly kind: 'ticket'; readonly id: string } |
  { readonly kind: 'ok' | 'invalid' | 'retry' | 'failed' };

function pushOrigin(env: WorkerEnv): URL | null {
  try {
    const url = new URL(env.EXPO_PUSH_ORIGIN ?? '');
    return url.protocol === 'https:' && url.hostname === 'exp.host' && url.username === '' &&
      url.password === '' && url.port === '' && url.pathname === '/' && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function priceAlertPushConfigured(env: WorkerEnv): boolean {
  return pushOrigin(env) !== null;
}

async function pushRequest(env: WorkerEnv, path: string, body: unknown) {
  const origin = pushOrigin(env);
  if (origin === null) throw new Error('Push delivery is not configured.');
  const phase = path.endsWith('/send') ? 'ticket' : 'receipt';
  const accessToken = env.EXPO_PUSH_ACCESS_TOKEN?.trim();
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
    // Explicitly reject non-2xx below without following redirects or forwarding credentials.
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
  }).catch((cause: unknown) => {
    const code = cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'fetch_failed';
    console.warn('[Price alerts]', { event: 'push_request_failed', phase, code });
    throw cause;
  });
  if (!response.ok) {
    console.warn('[Price alerts]', { event: 'push_request_rejected', phase, status: response.status });
    if (response.status === 429 || response.status >= 500) throw new Error('Push delivery temporarily unavailable.');
    return null;
  }
  const parsed = await readJsonBody(response, 64 * 1024);
  if (!parsed.ok) {
    console.warn('[Price alerts]', { event: 'push_response_invalid', phase, code: parsed.code });
    throw new Error('Invalid push response.');
  }
  return alertObject(parsed.payload)?.data;
}

function readStatus(value: unknown, ticket: boolean): PushStatus {
  const entry = alertObject(value);
  if (entry?.status === 'ok') {
    if (!ticket) return { kind: 'ok' };
    return typeof entry.id === 'string' && entry.id.length <= 128
      ? { kind: 'ticket', id: entry.id } : { kind: 'retry' };
  }
  if (entry?.status !== 'error') return { kind: 'retry' };
  const error = alertObject(entry.details)?.error;
  if (error === 'MessageRateExceeded' || error === 'ProviderError') return { kind: 'retry' };
  const code = error === 'InvalidCredentials' || error === 'MismatchSenderId' || error === 'DeviceNotRegistered'
    ? error : 'unknown';
  console.warn('[Price alerts]', { event: 'push_rejected', phase: ticket ? 'ticket' : 'receipt', code });
  return { kind: error === 'DeviceNotRegistered' ? 'invalid' : 'failed' };
}

export async function sendPriceAlertPush(env: WorkerEnv, jobs: readonly PushJob[]): Promise<PushStatus[]> {
  // A title and a body: two lines, which both platforms centre on the app icon.
  const data = await pushRequest(env, '/--/api/v2/push/send', jobs.map(({ alertId, body, token, title }) => ({
    to: token,
    title,
    body,
    channelId: PRICE_ALERT_CHANNEL,
    priority: 'high',
    sound: 'default',
    ttl: 3600,
    data: { type: PRICE_ALERT_PUSH_TYPE, alertId },
  })));
  if (data === null) return jobs.map(() => ({ kind: 'failed' }));
  if (!Array.isArray(data) || data.length !== jobs.length) {
    console.warn('[Price alerts]', { event: 'push_response_invalid', phase: 'ticket', code: 'missing_tickets' });
    throw new Error('Missing push tickets.');
  }
  return data.map((ticket) => readStatus(ticket, true));
}

export async function readPriceAlertReceipts(env: WorkerEnv, ids: readonly string[]): Promise<PushStatus[]> {
  const data = await pushRequest(env, '/--/api/v2/push/getReceipts', { ids });
  if (data === null) return ids.map(() => ({ kind: 'failed' }));
  return ids.map((id) => readStatus(alertObject(data)?.[id], false));
}
