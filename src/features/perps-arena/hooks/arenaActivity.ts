import { useSyncExternalStore } from 'react';

import type { ArenaLobby, ArenaSeat } from '@/integrations/perps-arena/protocol';
import { decimal } from '@/integrations/perps-arena/funds';
import { showAppToast } from '@/storage/appToast';
import {
  publishInAppNotification, readInAppNotificationStatus, readInAppNotifications, subscribeInAppNotifications,
  type InAppNotificationScopeToken,
} from '@/storage/inAppNotifications';
import { arenaNotice, arenaRef, arenaTitles } from '../notifications';

function currentActivity() {
  for (const item of readInAppNotifications()) {
    if (item.status !== 'info') continue;
    const event = arenaNotice(item)?.event;
    if (event === 'settling' || event === 'payout' || event === 'returning') return 'Check payout';
    if (event === 'confirming' || event === 'playing') return 'Resume match';
  }
  return null;
}

export function useArenaActivity() {
  return useSyncExternalStore(subscribeInAppNotifications, currentActivity, currentActivity);
}

/**
 * A cancelled seat gets a toast. It has no on-chain receipt to show in the bell.
 */
export function notifyArenaEnded(scopeToken: InAppNotificationScopeToken | null) {
  publishInAppNotification({
    scopeToken, kind: 'arena', status: 'cancelled', outcome: 'info',
    title: arenaTitles.ended, message: 'Your opponent left or your seat expired.',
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
  const match = arenaRef(seat.id);
  const correlations = [match];
  if (seat.phase === 'paired') {
    // A proven unsuccessful joint submission must stop advertising a live round.
    // Ordinary quote rotations have no funding event to record.
    if (f.renewed && readInAppNotificationStatus(match) === 'info') {
      publishInAppNotification({
        scopeToken, correlations, kind: 'arena', status: 'info', outcome: 'info',
        title: arenaTitles.review, message: 'No stake locked. Both players can approve a fresh stake.',
        toast: 'Review your stake again.',
      });
    }
    return;
  }
  if (seat.phase !== 'game') return;
  // A broadcast may still expire. Only the post-lock phases prove a joint bet was placed.
  if (['delegating', 'playing', 'result', 'settling', 'refresh', 'paid'].includes(f.phase) &&
      readInAppNotificationStatus(match) !== 'settled' && !readInAppNotificationStatus(arenaRef(seat.id, true))) {
    publishInAppNotification({
      scopeToken, correlations: [arenaRef(seat.id, true)], kind: 'arena', status: 'confirmed', outcome: 'success',
      title: arenaTitles.bet, amount: seat.stake + ' USDC', message: 'Locked in Arena escrow.',
      toast: f.phase === 'paid' ? false : 'Bet placed.',
    });
  }
  const result = seat.game.result;
  const refund = result?.outcome === 'tie' || result?.outcome === 'void';
  const matchNote = { scopeToken, correlations, kind: 'arena' } as const;
  if (f.phase === 'paid') {
    if (!result || f.payout === null) {
      publishInAppNotification({
        ...matchNote, status: 'settled', outcome: 'info', title: arenaTitles.complete,
        message: 'Match result unavailable.', toast: 'Match settled.',
      });
      return;
    }
    const lost = result.outcome === 'loss';
    const event = refund ? 'refund' : lost ? 'loss' : 'win';
    const message = refund ? (result.outcome === 'tie' ? 'Both players finished with the same PnL.' : 'The round was void.')
      : lost ? (result.reason === 'forfeit' ? 'You forfeited the match.' : 'Your opponent won the pot.')
      : `Prize includes your ${seat.stake} USDC stake.`;
    publishInAppNotification({
      ...matchNote, status: 'settled', outcome: lost ? 'info' : 'success',
      title: arenaTitles[event], message,
      amount: lost ? '−' + seat.stake + ' USDC' : decimal(f.payout) + ' USDC',
      toast: refund ? 'Stake refunded.' : lost ? 'You lost the match.' : 'Winnings received.',
    });
    return;
  }
  const event = result ? (refund ? 'returning' : result.outcome === 'win' ? 'payout' : 'settling')
    : f.phase === 'broadcast' ? 'confirming' : 'playing';
  const message = f.phase === 'refresh' ? 'Updating your balance.'
    : result ? 'Reopen Perps Arena to check settlement.'
      : f.phase === 'broadcast' ? 'Waiting for both stakes.'
        : `Resume your ${seat.stake} USDC match.`;
  publishInAppNotification({
    ...matchNote, status: 'info', outcome: 'info', title: arenaTitles[event], message,
    toast: result ? 'Settling match…' : f.phase === 'broadcast' ? 'Confirming stakes…' : false,
  });
}
