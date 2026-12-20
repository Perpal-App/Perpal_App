import { arenaNotice, arenaTitles, isArenaNotification } from '@/features/perps-arena/notifications';
import { decimal } from '@/integrations/perps-arena/funds';
import type { ArenaReceipt } from '@/integrations/perps-arena/history';
import type { InAppNotification } from '@/storage/inAppNotifications';
import { friendlyNotificationMessage } from '@/storage/notificationText';
import { privateIdentifier } from '@/storage/privateIdentifier';

import type { ActivityItem } from './activityItems';
import { hashFact } from './activityWalletItems';

export { isArenaNotification };
/** Null excludes main-wallet game history when inspecting a previous trading account. */
export type ArenaHistory = readonly ArenaReceipt[] | null;

const network = { label: 'Network', value: 'Solana devnet' };
const title = {
  stake: 'Arena stake',
  failed: 'Arena stake',
  win: 'Arena win',
  loss: 'Arena loss',
  refund: 'Arena refund',
};
const amount = (units: string) => decimal(units) + ' test USDC';

function chainRow(receipt: ArenaReceipt): ActivityItem {
  const { event, createdAtMs, signature, round, stake } = receipt;
  const result = event === 'tie' || event === 'void' ? 'refund' : event;
  const failed = event === 'failed';
  const detail = event === 'tie' ? 'Equal PnL' : event === 'void' ? 'Round void'
    : event === 'loss' ? 'Opponent won the pot' : event === 'win' ? 'Prize includes your stake'
      : failed ? 'Stake was not locked' : 'Locked in escrow';
  const sign = event === 'stake' ? '-' : event === 'loss' ? '' : '+';
  return {
    createdAtMs, detail, kind: 'arena', title: title[result],
    id: 'arena:' + privateIdentifier('arena-devnet-transaction', signature),
    outcome: failed ? 'error' : event === 'loss' ? 'info' : 'success',
    value: failed ? null : sign + amount(receipt.amount),
    ...(result === 'win' || result === 'loss' || result === 'refund' ? { arenaResult: result } : {}),
    facts: [
      { label: 'Details', value: detail },
      ...(event === 'stake' ? [] : [{ label: failed ? 'Attempted' : 'Stake', value: amount(stake) }]),
      { label: 'Match', value: round.slice(0, 8) },
      network,
      hashFact(signature),
    ],
  };
}

export function arenaRows(receipts: ArenaHistory, local: readonly InAppNotification[]): ActivityItem[] {
  if (receipts === null) return [];
  const rows: ActivityItem[] = [];
  const locked = new Set<string>();
  const settled = new Set<string>();
  const seen = new Set<string>();
  for (const receipt of receipts) {
    if (seen.has(receipt.signature)) continue;
    seen.add(receipt.signature);
    rows.push(chainRow(receipt));
    if (receipt.event === 'failed') continue;
    const key = 'wallet-operation:' + privateIdentifier('wallet-operation', 'arena.devnet.' + receipt.round);
    (receipt.event === 'stake' ? locked : settled).add(key);
  }

  // Keep the bell's one-per-match update available offline. Only an exact match can replace it.
  for (const item of local) {
    const notice = arenaNotice(item);
    if (!notice) continue;
    const { event } = notice;
    const opening = event === 'playing' || event === 'confirming' || event === 'review';
    if (item.correlationKeys.some(key => settled.has(key) || (opening && locked.has(key)))) continue;
    const detail = friendlyNotificationMessage(notice.detail);
    const result = event === 'win' || event === 'loss' || event === 'refund' ? event : null;
    const credit = result && result !== 'loss' && notice.amount?.match(/^(\d+(?:\.\d{1,6})?) USDC$/u);
    const lostStake = result === 'loss' && notice.amount?.match(/^[−-](\d+(?:\.\d{1,6})?) USDC$/u);
    rows.push({
      id: 'local:' + item.id, createdAtMs: item.createdAtMs, kind: 'arena', detail,
      outcome: item.outcome, title: result ? title[result] : arenaTitles[event],
      value: result === 'loss' ? '0 test USDC' : credit ? '+' + credit[1] + ' test USDC' : null,
      ...(result ? { arenaResult: result } : {}),
      facts: [
        { label: 'Details', value: detail },
        ...(lostStake ? [{ label: 'Stake', value: lostStake[1] + ' test USDC' }] : []),
        network,
      ],
    });
  }
  return rows;
}
