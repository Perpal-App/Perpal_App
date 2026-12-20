import { profile } from './instructions';

export async function devRpc<T>(method: string, params: unknown[], signal: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 6_000);
  try {
    const res = await fetch(profile.rpc, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      signal: controller.signal, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (!res.ok) throw new Error('Devnet unavailable.');
    const reply = await res.json();
    if (reply.id !== 1 || reply.error || reply.result === undefined) throw Error('Devnet unavailable.');
    return reply.result as T;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}
