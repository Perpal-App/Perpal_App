import { useSyncExternalStore } from 'react';

import type { ArenaLobby, ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal } from '@/integrations/perps-arena/funds';
import { showAppToast } from '@/storage/appToast';
import {
  publishInAppNotification, readInAppNotificationStatus, readVisibleNotifications, subscribeInAppNotifications,
  type InAppNotificationScopeToken,
} from '@/storage/inAppNotifications';

const active = 'Perps Arena';
const pending = 'Arena settlement';

function currentActivity() {
  const note = readVisibleNotifications().find(n =>
    n.kind === 'funding' && n.status === 'info' && (n.title === pending || n.title === active ||
      n.title === 'Arena settlement · Devnet' || n.title === 'Perps Arena · Devnet'));
  return note?.title.startsWith(pending) ? 'Check payout' : note ? 'Resume match' : null;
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

function notifyPosition(previous: ArenaSeat | null | undefined, current: ArenaSeat) {
  if (previous?.phase !== 'game' || current.phase !== 'game' || previous.id !== current.id ||
      current.game.result || previous.game.side === current.game.side) return;
  const message = !current.game.side ? 'Position closed.' : previous.game.side ? 'Position reversed.'
    : current.game.side === 'long' ? 'Long opened.' : 'Short opened.';
  showAppToast({ outcome: current.game.side ? 'success' : 'info', message });
}

export function notifyArena(
  lobby: ArenaLobby, scopeToken: InAppNotificationScopeToken | null, previous?: ArenaSeat | null,
) {
  const seat = lobby.seat;
  if (seat) notifyPosition(previous, seat);
  if (lobby.network !== 'devnet' || !seat || seat.phase === 'searching' || !seat.funding) return;
  const f = seat.funding;
  // A live price or position change has no funding event to publish.
  if (seat.phase === 'game' && previous?.phase === 'game' && previous.id === seat.id &&
      f.phase === 'playing' && previous.funding?.phase === 'playing' && !seat.game.result) return;
  const match = { namespace: 'wallet-operation' as const, value: 'arena.devnet.' + seat.id };
  const correlations = [match];
  if (seat.phase === 'paired') {
    // A proven unsuccessful joint submission must stop advertising a live round.
    // Ordinary quote rotations have no funding event to record.
    if (f.renewed && readInAppNotificationStatus(match) === 'info') {
      publishInAppNotification({
        scopeToken, correlations, kind: 'funding', status: 'info', outcome: 'info',
        title: 'Arena stake', message: 'No stake locked. Both players can approve a fresh stake.',
        toast: 'Review your stake again.',
      });
    }
    return;
  }
  const paid = f.phase === 'paid';
  const result = seat.phase === 'game' && seat.game.result;
  const refund = result && (result.outcome === 'tie' || result.outcome === 'void');
  const title = paid ? (refund ? 'Arena refund' : 'Arena settled') : result ? pending : active;
  const message = paid ? `Received ${decimal(f.payout!)} USDC on a ${seat.stake} USDC stake.`
    : f.phase === 'refresh' ? 'Transfer confirmed. Updating balances.'
      : result ? 'Reopen Perps Arena to check settlement.'
        : f.phase === 'broadcast' ? 'Confirming both stakes.'
          : `Reopen Perps Arena to resume your ${seat.stake} USDC match.`;
  const toast = paid ? (refund ? 'Stake refunded.' : f.payout === '0' ? 'Match settled.' : 'Winnings received.')
    : result ? 'Settling match…' : f.phase === 'broadcast' ? 'Confirming stakes…' : 'Stakes locked.';
  publishInAppNotification({
    scopeToken, correlations, kind: 'funding', status: paid ? 'settled' : 'info',
    outcome: paid ? 'success' : 'info', title, message, toast,
  });
}
