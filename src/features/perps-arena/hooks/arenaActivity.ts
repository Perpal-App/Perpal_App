import { useSyncExternalStore } from 'react';

import type { ArenaLobby } from '@/integrations/perps-arena/protocol';
import { decimal } from '@/integrations/perps-arena/funds';
import {
  publishInAppNotification, readInAppNotificationStatus, readVisibleNotifications, subscribeInAppNotifications,
  type InAppNotificationScopeToken,
} from '@/storage/inAppNotifications';

const active = 'Perps Arena · Devnet';
const pending = 'Arena settlement · Devnet';

function currentActivity() {
  const note = readVisibleNotifications().find(n =>
    n.kind === 'funding' && n.status === 'info' && (n.title === pending || n.title === active));
  return note?.title === pending ? 'Check payout' : note ? 'Resume match' : null;
}

export function useArenaActivity() {
  return useSyncExternalStore(subscribeInAppNotifications, currentActivity, currentActivity);
}

/**
 * A seat ended without this player leaving (the opponent left, or the reservation ran out): one entry in the
 * bell, with its one-line toast. The lobby itself shows nothing; it is already back to the pools.
 */
export function notifyArenaEnded(scopeToken: InAppNotificationScopeToken | null) {
  publishInAppNotification({
    scopeToken, kind: 'funding', status: 'cancelled', outcome: 'info',
    title: 'Perps Arena', message: 'Your opponent left or your seat expired. Pick a pool to play again.',
    toast: 'Opponent left or seat expired.',
  });
}

export function notifyArena(lobby: ArenaLobby, scopeToken: InAppNotificationScopeToken | null) {
  const seat = lobby.seat;
  if (lobby.network !== 'devnet' || !seat || seat.phase === 'searching' || !seat.funding) return;
  const f = seat.funding;
  const match = { namespace: 'wallet-operation' as const, value: 'arena.devnet.' + seat.id };
  const correlations = [match];
  if (seat.phase === 'paired') {
    // A proven unsuccessful joint submission must stop advertising a live round.
    // Ordinary quote rotations have no funding event to record.
    if (f.renewed && readInAppNotificationStatus(match) === 'info') {
      publishInAppNotification({
        scopeToken, correlations, kind: 'funding', status: 'info', outcome: 'info',
        title: 'Arena stake · Devnet', message: 'No stake locked. Both players can approve a fresh stake.',
      });
    }
    return;
  }
  const paid = f.phase === 'paid';
  const result = seat.phase === 'game' && seat.game.result;
  const refund = result && (result.outcome === 'tie' || result.outcome === 'void');
  const title = paid ? (refund ? 'Arena refund · Devnet' : 'Arena settled · Devnet') : result ? pending : active;
  const message = paid ? `Received ${decimal(f.payout!)} test USDC on a ${seat.stake} USDC stake.`
    : f.phase === 'refresh' ? 'Transfer confirmed. Updating devnet balances.'
      : result ? 'Reopen Perps Arena to check settlement.'
        : f.phase === 'broadcast' ? 'Confirming both stakes on devnet.'
          : `Reopen Perps Arena to resume your ${seat.stake} test USDC match.`;
  publishInAppNotification({
    scopeToken, correlations, kind: 'funding', status: paid ? 'settled' : 'info',
    outcome: paid ? 'success' : 'info', title, message,
  });
}
