import { useSyncExternalStore } from 'react';

import type { ArenaLobby } from '@/integrations/perps-arena/protocol';
import { decimal } from '@/integrations/perps-arena/funds';
import {
  publishInAppNotification, readVisibleNotifications, subscribeInAppNotifications,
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

export function notifyArena(lobby: ArenaLobby, scopeToken: InAppNotificationScopeToken | null) {
  const seat = lobby.seat;
  if (lobby.network !== 'devnet' || !seat || seat.phase === 'searching' || !seat.funding) return;
  const f = seat.funding;
  if (f.phase === 'preparing' || f.phase === 'review') return;
  const correlations = [{ namespace: 'wallet-operation' as const, value: 'arena.devnet.' + seat.id }];
  if (f.phase === 'failed') {
    if (currentActivity()) publishInAppNotification({
      scopeToken, correlations, kind: 'funding', status: 'cancelled', outcome: 'info',
      title: 'Arena expired · Devnet', message: 'Both stakes were not locked. No match started.',
    });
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
