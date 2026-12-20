import { decimal } from '@/integrations/perps-arena/funds';
import type { ArenaReceipt } from '@/integrations/perps-arena/history';
import { privateIdentifier } from '@/storage/privateIdentifier';

import type { ActivityItem } from './activityItems';
import { hashFact } from './activityWalletItems';

export { isArenaNotification } from '@/features/perps-arena/notifications';
/** Null excludes main-wallet game history when inspecting a previous trading account. */
export type ArenaHistory = readonly ArenaReceipt[] | null;

const network = { label: 'Network', value: 'Solana devnet' };
const title = {
  stake: 'Bet placed',
  win: 'Arena win',
  loss: 'Arena loss',
  refund: 'Arena refund',
};
const amount = (units: string) => decimal(units) + ' test USDC';

function chainRow(receipt: ArenaReceipt): ActivityItem | null {
  const { event, createdAtMs, signature, round, stake } = receipt;
  if (event === 'failed') return null;
  const result = event === 'tie' || event === 'void' ? 'refund' : event;
  const detail = event === 'tie' ? 'Equal PnL' : event === 'void' ? 'Round void'
    : event === 'loss' ? 'Opponent won the pot' : event === 'win' ? 'Prize includes your stake'
      : 'Locked in Arena escrow';
  const sign = event === 'stake' ? '-' : event === 'loss' ? '' : '+';
  return {
    createdAtMs, detail, kind: 'arena', title: title[result],
    id: 'arena:' + privateIdentifier('arena-devnet-transaction', signature),
    outcome: event === 'loss' ? 'info' : 'success',
    value: sign + amount(receipt.amount),
    ...(result === 'win' || result === 'loss' || result === 'refund' ? { arenaResult: result } : {}),
    facts: [
      { label: 'Details', value: detail },
      ...(event === 'stake' ? [] : [{ label: 'Stake', value: amount(stake) }]),
      { label: 'Match', value: round.slice(0, 8) },
      network,
      hashFact(signature, 'devnet'),
    ],
  };
}

/** History only lists actual money movements and their final on-chain result. */
export function arenaRows(receipts: ArenaHistory): ActivityItem[] {
  const rows: ActivityItem[] = [];
  const seen = new Set<string>();
  for (const receipt of receipts ?? []) {
    if (seen.has(receipt.signature)) continue;
    const row = chainRow(receipt);
    if (row) {
      seen.add(receipt.signature);
      rows.push(row);
    }
  }
  return rows;
}
