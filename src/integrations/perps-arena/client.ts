import { randomUUID } from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import { GatewayError, postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import { ARENA_OPERATION, ARENA_PATH, parseArenaLobby, type ArenaNetwork, type ArenaRequest } from './protocol';
import type { Approval, Participant } from './funds';

export async function requestArena(
  signer: GatewayRequestSigner, action: ArenaRequest, signal: AbortSignal, network?: ArenaNetwork,
  person?: Participant, proof?: Approval,
) {
  const config = readAppConfig();
  if (!config.ok) throw new GatewayError('Arena unavailable.', 503, 'arena_unavailable');
  if (action.action !== 'status' && !network) throw new GatewayError('Refresh Arena.', 409, 'arena_network_changed');
  const body = action.action === 'status' ? action : { ...action, network };
  const key = body.action === 'status' ? null : randomUUID();
  const request = () => postSignedGatewayRequest<unknown>({
    body: { ...body, ...(person ? { person } : {}), ...(proof ? { proof } : {}) },
    signer, signal, cluster: config.value.cluster, operation: ARENA_OPERATION,
    url: new URL(ARENA_PATH, config.value.api.origin).toString(),
    ...(key === null ? {} : { idempotencyKey: key }),
    timeoutMs: action.action === 'move' || action.action === 'status' ? 2_000 : 5_000,
  });

  const data = await request().catch((cause: unknown) => {
    // Resolve an uncertain write with the original key. Never replay a cancelled request.
    if (signal.aborted || key === null || !(cause instanceof GatewayError) ||
        !['request_timeout', 'network_error'].includes(cause.code)) throw cause;
    return request();
  });
  const lobby = parseArenaLobby(data);
  if (!lobby) throw new GatewayError('Invalid Arena response.', 502, 'arena_invalid_response');
  if (network && network !== lobby.network) throw new GatewayError('Refresh Arena.', 409, 'arena_network_changed');
  return lobby;
}

/** The same reasons as `arenaMessage`, each one toast line (at most `TOAST_MESSAGE_LIMIT`, 30 characters). */
export function arenaToast(error: unknown): string {
  if (error instanceof GatewayError) {
    switch (error.code) {
      case 'arena_rpc': return 'Devnet is unavailable.';
      case 'arena_sol': return 'Not enough devnet SOL.';
      case 'arena_usdc': return 'Not enough devnet USDC.';
      case 'arena_simulation': return 'Funding check failed.';
      case 'arena_cancelled': return 'Wallet approval stopped.';
      case 'arena_room_unavailable': return 'Room is full or expired.';
      case 'arena_changed': return 'The stake changed.';
      case 'arena_network_changed': return 'Arena switched networks.';
      case 'arena_move_rejected': return 'Move missed its tick.';
      case 'arena_round_changed': return 'The round changed.';
      case 'arena_recording_busy': return 'MagicBlock is catching up.';
      case 'arena_expired': return 'Your reservation ended.';
      case 'arena_busy': return 'You already have a seat.';
      case 'arena_invalid': return 'Check the stake or code.';
      case 'rate_limited': return 'Too many requests.';
      case 'request_timeout': return 'Arena didn’t respond.';
      case 'not_found':
      case 'arena_unavailable': return 'Matchmaking is unavailable.';
    }
  }
  return 'Couldn’t reach the Arena.';
}

export function arenaMessage(error: unknown): string {
  if (error instanceof GatewayError) {
    switch (error.code) {
      case 'arena_rpc': return 'Devnet is unavailable. Check your connection and try again.';
      case 'arena_sol': return 'You need more devnet SOL to cover the temporary reserve.';
      case 'arena_usdc': return 'You need more devnet USDC for this stake.';
      case 'arena_simulation': return 'Funding simulation failed. Both wallets need devnet SOL and USDC.';
      case 'arena_cancelled': return 'Wallet approval stopped. No stake was submitted by this device.';
      case 'arena_room_unavailable': return 'That room is full or expired. Check the code.';
      case 'arena_changed': return 'The stake changed. Check the latest terms.';
      case 'arena_network_changed': return 'Arena switched networks. Review the match again.';
      case 'arena_move_rejected': return 'Move missed its tick. Check your position and try again.';
      case 'arena_round_changed': return 'The round changed. Check the latest result.';
      case 'arena_recording_busy': return 'MagicBlock is catching up. Try again shortly.';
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
