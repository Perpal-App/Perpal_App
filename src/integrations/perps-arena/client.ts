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
    timeoutMs: action.action === 'move' || action.action === 'status' || action.action === 'setup' ? 2_000 : 5_000,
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

/**
 * A seat's funding issue (the server's own sentence, `arenaDriver.ts` and `arenaPayout.ts`) as one toast line,
 * with whether it is only progress (the server is already retrying) rather than a failure.
 */
export function arenaIssueToast(issue: string): { readonly message: string; readonly outcome: 'info' | 'error' } {
  if (issue.startsWith('Connection delayed') && /\bget(Transaction|SignaturesForAddress)\b/.test(issue)) {
    return { message: 'Checking settlement receipt…', outcome: 'info' };
  }
  if (issue.startsWith('Connection')) return { message: 'Connection delayed. Retrying.', outcome: 'info' };
  if (issue.startsWith('The move missed')) return { message: 'Move missed its tick.', outcome: 'error' };
  if (issue.startsWith('The side missed')) return { message: 'Side missed the start.', outcome: 'error' };
  if (issue.startsWith('The stake agreement expired')) return { message: 'Refreshing stake…', outcome: 'info' };
  return { message: 'Arena hit a snag. Retrying.', outcome: 'info' };
}

/** Why an Arena request failed, as one toast line (at most `TOAST_MESSAGE_LIMIT`, 30 characters). */
export function arenaToast(error: unknown): string {
  if (error instanceof GatewayError) {
    switch (error.code) {
      case 'arena_rpc': return 'Network unavailable.';
      case 'arena_balances': return 'Checking both balances.';
      case 'arena_quote_expired': return 'Review the refreshed stake.';
      case 'arena_sol': return 'Not enough SOL.';
      case 'arena_usdc': return 'Not enough USDC.';
      case 'arena_simulation': return 'Funding check failed.';
      case 'arena_cancelled': return 'Wallet approval stopped.';
      case 'arena_room_unavailable': return 'Room is full or expired.';
      case 'arena_changed': return 'The stake changed.';
      case 'arena_network_changed': return 'Arena switched networks.';
      case 'arena_move_rejected': return 'Action rejected. Check round.';
      case 'arena_setup_locked': return 'Setup locked. Check terms.';
      case 'arena_side_missed': return 'Side not locked. Check round.';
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
