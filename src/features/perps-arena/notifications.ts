import { privateIdentifier } from '@/storage/privateIdentifier';
import type { ArenaReceipt } from '@/integrations/perps-arena/history';
import type { InAppNotification } from '@/storage/inAppNotifications';
import { stakeUnits } from '@/integrations/perps-arena/funds';

/** Bet and settlement have distinct identifiers so the result never replaces the wager. */
export const arenaRef = (round: string, bet = false) => ({
  namespace: 'wallet-operation' as const,
  value: (bet ? 'arena.devnet.bet.' : 'arena.devnet.') + round,
});

export function matchesArenaReceipt(item: InAppNotification, receipt: ArenaReceipt) {
  const notice = arenaNotice(item);
  if (!notice || receipt.event === 'failed') return false;
  const event = receipt.event === 'stake' ? 'bet'
    : receipt.event === 'tie' || receipt.event === 'void' ? 'refund' : receipt.event;
  if (notice.event !== event && !(notice.event === 'complete' && event !== 'bet')) return false;
  const ref = arenaRef(receipt.round, event === 'bet');
  return item.correlationKeys.includes(ref.namespace + ':' + privateIdentifier(ref.namespace, ref.value));
}
export const arenaTitles = {
  bet: 'Bet placed',
  win: 'You won',
  loss: 'You lost',
  refund: 'Stake refunded',
  playing: 'Match in progress',
  confirming: 'Confirming stakes',
  review: 'Review stake',
  payout: 'Payout pending',
  returning: 'Refund pending',
  settling: 'Settling match',
  ended: 'Match cancelled',
  complete: 'Match settled',
} as const;

export type ArenaEvent = keyof typeof arenaTitles;
type Notice = { event: ArenaEvent; amount: string | null; detail: string };

const oldTitles = new Set(['Perps Arena', 'Arena stake', 'Arena settlement', 'Arena settled', 'Arena refund']);
const oldTitle = (title: string) => title.replace(/ · Devnet$/u, '');

export function isArenaNotification(item: InAppNotification) {
  return item.kind === 'arena' || (item.kind === 'funding' && oldTitles.has(oldTitle(item.title)));
}

// Old records contain only the returned pot and the stake in a sentence.
// Compare exact units and leave ambiguous settlements neutral.
const receipt = /^Received (\d{1,14}(?:\.\d{1,6})?) (?:test )?USDC on a (\d{1,13}(?:\.\d{1,6})?) (?:test )?USDC stake\.?$/iu;

export function arenaNotice(item: InAppNotification): Notice | null {
  if (!isArenaNotification(item)) return null;
  const detail = item.message;
  const amount = item.amount ?? null;
  if (item.kind === 'arena') {
    const event = (Object.keys(arenaTitles) as ArenaEvent[]).find(key => arenaTitles[key] === item.title);
    return { event: event ?? 'complete', amount, detail };
  }

  const title = oldTitle(item.title);
  if (title === 'Arena settled' || title === 'Arena refund') {
    const [, payout, stake] = receipt.exec(detail) ?? [];
    if (payout && stake) {
      const paid = stakeUnits(payout);
      const bet = stakeUnits(stake);
      if (bet === 0n) return { event: 'complete', amount, detail };
      if (title === 'Arena settled' && paid === 0n) {
        return { event: 'loss', amount: '−' + stake + ' USDC', detail: 'Your opponent won the pot.' };
      }
      if (title === 'Arena settled' && paid === bet * 2n) {
        return { event: 'win', amount: payout + ' USDC', detail: 'Prize includes your ' + stake + ' USDC stake.' };
      }
      if (paid === bet) {
        return { event: 'refund', amount: payout + ' USDC', detail: 'Your stake was returned.' };
      }
    }
    return { event: title === 'Arena refund' ? 'refund' : 'complete', amount, detail };
  }
  if (title === 'Arena settlement') return { event: 'settling', amount, detail };
  if (title === 'Arena stake') return { event: 'review', amount, detail };
  if (item.status === 'cancelled') return { event: 'ended', amount, detail };
  return { event: detail.startsWith('Confirming') ? 'confirming' : 'playing', amount, detail };
}
