import { isArenaId, parseArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import type { WorkerEnv } from './env';
import { errorResponse, jsonResponse } from './gatewayResponses';

export async function handlePerpsArena(input: {
  env: WorkerEnv; owner: string; bodyHash: string; key: string | null;
  traceId: string; payload: unknown; signal: AbortSignal;
}) {
  const reject = (status: number, code: string, message: string) => ({
    response: errorResponse(status, code, message, input.traceId), outcome: status >= 500 ? 'error' : 'rejected',
  });
  const request = parseArenaRequest(input.payload);
  if (!request) return reject(400, 'arena_invalid', 'Check the match details.');
  if (request.action !== 'status' && !isArenaId(input.key)) {
    return reject(400, 'idempotency_key_required', 'A request key is required.');
  }
  if (input.signal.aborted) return reject(499, 'request_cancelled', 'Request cancelled.');
  const unavailable = () => reject(503, 'arena_unavailable', 'Perps Arena is unavailable.');
  const { PERPS_ARENA, SOLANA_CLUSTER } = input.env;
  if (!PERPS_ARENA || SOLANA_CLUSTER !== 'mainnet') return unavailable();
  try {
    const result = await PERPS_ARENA.getByName(SOLANA_CLUSTER).lobby({
      owner: input.owner, bodyHash: input.bodyHash, key: input.key ?? '', request,
    });
    if ('error' in result) return reject(409, result.error, 'Refresh the Arena and check the match details.');
    const response = jsonResponse(result);
    response.headers.set('cache-control', 'no-store');
    return { response, outcome: 'ok' };
  } catch {
    return unavailable();
  }
}
