import type { ActivityItem } from '@/features/portfolio/components/activityItems';
import { colors } from '@/theme/tokens';

/**
 * Which way value moved, resolved once for the whole row.
 *
 * Read from the sign already printed on the amount rather than re-derived from the event kind, and
 * that ordering matters: a funding payment goes either way round and a balance transfer can be a
 * credit or a debit, so deriving direction from the kind would eventually disagree with the number
 * sitting beside it. An unsigned amount is a move that changed nothing — an exchange, or a hop
 * between two wallets the same person owns.
 */
export type ActivityDirection = 'error' | 'in' | 'neutral' | 'out';

export function activityDirection(item: ActivityItem): ActivityDirection {
  if (item.outcome === 'error') return 'error';
  if (item.value?.startsWith('+') === true) return 'in';
  if (item.value?.startsWith('-') === true) return 'out';
  return 'neutral';
}

/**
 * The event's colour, which the row carries in its text now that it has no mark to carry it: green for
 * value arriving, red for value leaving or for a failure, and full-contrast white for a move that is
 * neither, which is still the row's primary figure.
 */
export function activityAmountColor(direction: ActivityDirection): string {
  if (direction === 'in') return colors.positive;
  if (direction === 'out' || direction === 'error') return colors.negative;
  return colors.textPrimary;
}

/** Words that mark an event still in flight, in the titles the app and the venue write. */
const PENDING = /submitted|confirming|pending|reconciling|crediting|settling|syncing/iu;

export type ActivityState = {
  readonly failed: boolean;
  readonly status: string;
  readonly pending: boolean;
  /** One plain line for what happened: "Sent", "Sending", "Send failed", "Deposited". */
  readonly title: string;
};

/**
 * Where an event stands, read once for the row and its details card. Local events get a plain title
 * instead of the notification's wording; trades and venue events already read plainly.
 */
export function activityState(item: ActivityItem): ActivityState {
  const failed = item.outcome === 'error';
  const pending = !failed && PENDING.test(item.title);
  const localMatch = item.kind === 'arena' && item.id.startsWith('local:');
  const status = failed ? 'Failed' : pending ? 'Pending' : localMatch ? 'Match update' : 'Confirmed';
  return { failed, pending, status, title: plainTitle(item, failed, pending) };
}

function plainTitle(item: ActivityItem, failed: boolean, pending: boolean): string {
  // A wallet send that landed and failed on chain reads like the local one: "Send failed", not "Sent".
  if (!item.id.startsWith('local:')) {
    return failed && item.kind === 'withdrawal' && item.title === 'Sent' ? 'Send failed' : item.title;
  }
  if (item.kind === 'withdrawal') return failed ? 'Send failed' : pending ? 'Sending' : 'Sent';
  if (item.kind === 'funding') return failed ? 'Deposit failed' : pending ? 'Depositing' : 'Deposited';
  if (item.kind === 'swap') return failed ? 'Swap failed' : pending ? 'Swapping' : 'Swapped';
  return failed && item.kind === 'trade' ? 'Trade failed' : item.title;
}
