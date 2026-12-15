import { randomUUID } from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import { GatewayError, postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import { ARENA_OPERATION, ARENA_PATH, parseArenaLobby, type ArenaRequest } from './protocol';

export async function requestArena(signer: GatewayRequestSigner, body: ArenaRequest, signal: AbortSignal) {
  const config = readAppConfig();
  if (!config.ok) throw new GatewayError('Arena unavailable.', 503, 'arena_unavailable');
  const key = body.action === 'status' ? null : randomUUID();
  const request = () => postSignedGatewayRequest<unknown>({
    body, signer, signal, cluster: config.value.cluster, operation: ARENA_OPERATION,
    url: new URL(ARENA_PATH, config.value.api.origin).toString(),
    ...(key === null ? {} : { idempotencyKey: key }),
    timeoutMs: 5_000,
  });

  const data = await request().catch((cause: unknown) => {
    // Resolve an uncertain write with the original key. Never replay a cancelled request.
    if (signal.aborted || key === null || !(cause instanceof GatewayError) ||
        !['request_timeout', 'network_error'].includes(cause.code)) throw cause;
    return request();
  });
  const lobby = parseArenaLobby(data);
  if (!lobby) throw new GatewayError('Invalid Arena response.', 502, 'arena_invalid_response');
  return lobby;
}

export function arenaMessage(error: unknown): string {
  if (error instanceof GatewayError) {
    switch (error.code) {
      case 'arena_room_unavailable': return 'That room is full or expired. Check the code.';
      case 'arena_changed': return 'The stake changed. Check the latest terms.';
      case 'arena_expired': return 'This reservation ended. Find another match.';
      case 'arena_busy': return 'You already have a seat. Refresh to see it.';
      case 'arena_invalid': return 'Check the stake or room code.';
      case 'rate_limited': return 'Too many requests. Try again shortly.';
      case 'request_timeout': return 'The Arena didn’t respond. Check your connection.';
      case 'not_found':
      case 'arena_unavailable': return 'Matchmaking is unavailable right now.';
    }
  }
  return 'Couldn’t reach the Arena. Check your connection.';
}
