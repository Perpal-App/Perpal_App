import { isArenaId, isArenaNetwork, parseArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import type { WorkerEnv } from './env';
import { participant, approval } from '../../../src/integrations/perps-arena/funds';
import { errorResponse, jsonResponse } from './gatewayResponses';

export async function handlePerpsArena(input: {
  env: WorkerEnv; owner: string; bodyHash: string; key: string | null;
  traceId: string; payload: unknown; signal: AbortSignal;
}) {
  const reject = (status: number, code: string, message: string) => ({
    response: errorResponse(status, code, message, input.traceId), outcome: status >= 500 ? 'error' : 'rejected',
  });
  const payload = input.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return reject(400, 'arena_invalid', 'Check the match details.');
  }
  const { network, person, proof, ...body } = payload as Record<string, unknown>;
  const request = parseArenaRequest(body);
  if (!request) return reject(400, 'arena_invalid', 'Check the match details.');
  if (request.action !== 'status' && !isArenaId(input.key)) {
    return reject(400, 'idempotency_key_required', 'A request key is required.');
  }
  if (input.signal.aborted) return reject(499, 'request_cancelled', 'Request cancelled.');
  const unavailable = () => reject(503, 'arena_unavailable', 'Perps Arena is unavailable.');
  const { PERPS_ARENA, PERPS_ARENA_NETWORK: active } = input.env;
  if (!PERPS_ARENA || !isArenaNetwork(active)) return unavailable();
  if (active === 'devnet' && (!participant(person) || !input.env.PERPS_ARENA_DEVNET_SESSION)) {
    return reject(503, 'arena_unavailable', 'Update the Arena client to play.');
  }
  if (proof !== undefined && (!approval(proof) || (request.action !== 'move' && request.action !== 'forfeit'))) {
    return reject(400, 'arena_invalid', 'Invalid move approval.');
  }
  // The signed body pins every mutation to the profile seen during discovery.
  if (network !== active && (request.action !== 'status' || network !== undefined)) {
    return reject(409, 'arena_network_changed', 'Refresh to review the current Arena network.');
  }
  try {
    const result = await PERPS_ARENA.getByName('arena:v2:' + active).lobby({
      owner: input.owner, bodyHash: input.bodyHash, key: input.key ?? '', request,
      ...(participant(person) ? { person } : {}), ...(approval(proof) ? { proof } : {}),
    });
    if ('error' in result) return reject(409, result.error, 'Refresh the Arena and check the match details.');
    if (result.network !== active) return unavailable();
    const response = jsonResponse(result);
    if ('engine' in result) response.headers.set('x-perpal-arena', result.engine);
    response.headers.set('cache-control', 'no-store');
    return { response, outcome: 'ok' };
  } catch {
    return unavailable();
  }
}
