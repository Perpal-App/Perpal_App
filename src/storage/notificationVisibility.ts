import { arenaNotice } from '@/features/perps-arena/notifications';
import type { InAppNotification } from './inAppNotifications';

/**
 * The trading account's own plumbing: USDC moved into it for a trade, the automatic return to the wallet,
 * balance and funding-payment updates. Recorded, but never shown on its own in the bell or the history:
 * the trade it serves is the event the reader cares about. Everything else (trades, swaps, sends,
 * receives, wallet deposits, setup and recovery) is shown. Matched by title so events stored before this
 * rule are covered too.
 */
const PERPS_PLUMBING_TITLES: ReadonlySet<string> = new Set([
  'Phoenix deposit credited',
  'Phoenix deposit failed',
  'Trading deposit confirmed',
  'Trading funds available',
  'Trading withdrawal settled',
  'Trading balance updated',
  'Funding payment settled',
  'Back in wallet',
  'Return to wallet failed',
]);

export function isPerpsPlumbing(item: Pick<InAppNotification, 'kind' | 'title'>): boolean {
  return item.kind !== 'trade' && item.kind !== 'wallet' && PERPS_PLUMBING_TITLES.has(item.title);
}

/** Match progress is useful for resuming a game, but only a placed bet and a result belong in the bell. */
export function visibleInBell(item: InAppNotification) {
  if (isPerpsPlumbing(item)) return false;
  const notice = arenaNotice(item);
  if (!notice) return true;
  if (notice.event === 'bet') return item.status === 'confirmed';
  return (item.status === 'settled' || item.status === 'confirmed') &&
    ['win', 'loss', 'refund', 'complete'].includes(notice.event);
}
