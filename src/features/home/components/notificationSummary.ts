import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { arenaNotice, arenaTitles, type ArenaEvent } from '@/features/perps-arena/notifications';
import { isStalePending, type InAppNotification } from '@/storage/inAppNotifications';
import { friendlyNotificationMessage, withoutVenueName } from '@/storage/notificationText';

/** One fact in a row's details: a token's logo or a 3D mark, a label, and the value. */
export type NotificationFact = {
  readonly label: string;
  readonly value: string;
  readonly icon: Icon3DName;
  /** Shown instead of `icon` when its logo is known. */
  readonly token?: string;
  readonly tone?: 'up' | 'down';
  /** A status fact: drawn as a solid tick, cross, clock or info disc in its colour, the value in it. */
  readonly status?: NotificationStatusTone;
};

export type NotificationStatusTone = 'done' | 'failed' | 'pending' | 'cancelled' | 'info';

export type NotificationSummary = {
  readonly arenaIcon?: Icon3DName;
  /** The line's words: the pair for a swap (`pair` draws it with logos), a short name otherwise. */
  readonly title: string;
  readonly pair: readonly [string, string] | null;
  /** The figure on the right, and the token whose logo stands beside it. */
  readonly amount: string | null;
  readonly amountToken: string | null;
  readonly facts: readonly NotificationFact[];
};

const ARENA_MARKS: Readonly<Record<ArenaEvent, Icon3DName>> = {
  bet: 'swords',
  win: 'crown',
  loss: 'sadFace',
  refund: 'roundTrip',
  confirming: 'hourglass',
  playing: 'swords',
  review: 'retry',
  payout: 'coinPair',
  returning: 'roundTrip',
  settling: 'stopwatch',
  ended: 'clock',
  complete: 'swords',
};

const SHORT_TITLES: Readonly<Record<string, string>> = {
  'Direct withdrawal confirmed': 'Sent',
  'Direct withdrawal submitted': 'Sending',
  'Direct withdrawal failed': 'Send failed',
  'Open order confirmed': 'Position opened',
  'Close order confirmed': 'Position closed',
  'Order request accepted': 'Order sent',
  'Order transaction confirmed': 'Order confirmed',
  'Order status pending': 'Order pending',
  'Order already cancelled': 'Order cancelled',
  'Cancellation reconciling': 'Cancel pending',
  'Command still reconciling': 'Cancel pending',
  'Cancellation not confirmed': 'Cancel failed',
  'Cancellation not accepted': 'Cancel failed',
  'Close status pending': 'Close pending',
  'Position not closed': 'Close failed',
  'Phoenix deposit credited': 'Deposited',
  'Phoenix deposit failed': 'Deposit failed',
  'Trading deposit confirmed': 'Deposited',
  'Trading funds available': 'Funds available',
  'Trading withdrawal settled': 'Withdrawn',
  'Trading balance updated': 'Balance updated',
  'Funding payment settled': 'Funding paid',
  'Trading setup complete': 'Trading ready',
  'Trading setup paused': 'Setup paused',
  'Account recovery needed': 'Recovery needed',
  'Trading wallet recovered': 'Wallet recovered',
  'Recorded wallet preserved': 'Wallet kept',
};

const SWAP_MESSAGE = /([<\d][\d.,]*)\s+([A-Za-z0-9]{2,10})\s*→\s*([A-Za-z0-9]{2,10})/u;
const SEND_MESSAGE = /^([<\d][\d.,]*)\s+([A-Za-z0-9]{2,10})\s+reached\s+(\S+?)\.?$/u;

/**
 * What a notification shows: one line, and a few facts for its details. Read from the amount and tokens
 * the event was published with, or, for events written before those existed, from its message. A
 * failure's reason is always a readable sentence, never a diagnostic.
 */
export function summarizeNotification(item: InAppNotification): NotificationSummary {
  const arena = arenaNotice(item);
  if (arena) {
    const { event, amount, detail } = arena;
    const icon = ARENA_MARKS[event];
    const label = event === 'bet' ? 'Stake' : event === 'win' ? 'Prize' : event === 'loss' ? 'Stake lost' : 'Refund';
    const facts: NotificationFact[] = [];
    if (amount && (event === 'bet' || event === 'win' || event === 'loss' || event === 'refund')) {
      facts.push({ icon, label, value: amount });
    }
    facts.push({ icon: 'info', label: 'Details', value: detail });
    return { arenaIcon: icon, title: arenaTitles[event], pair: null, amount, amountToken: null, facts };
  }
  const stale = isStalePending(item, Date.now());
  const failed = item.outcome === 'error' || stale;
  // No time fact: the row's subheading already shows the time, under the day's header.
  if (item.kind === 'price-alert') {
    return {
      title: item.title,
      pair: null,
      amount: item.amount ?? null,
      amountToken: null,
      facts: [{ icon: 'dollar', label: 'Crossing', value: item.message }],
    };
  }
  const state = statusOf(item);
  const status: NotificationFact = { icon: 'info', label: 'Status', value: state.label, status: state.tone };
  const reason: NotificationFact | null = failed
    ? { icon: 'info', label: 'Reason', value: stale ? 'Did not confirm on Solana' : shortReason(friendlyNotificationMessage(item.message)), tone: 'down' }
    : null;

  if (item.kind === 'wallet' && /^swap/iu.test(item.title)) {
    const parsed = SWAP_MESSAGE.exec(item.message);
    const from = item.tokens?.[0] ?? parsed?.[2] ?? null;
    const to = item.tokens?.[1] ?? parsed?.[3] ?? null;
    const amount = item.amount ?? (parsed === null ? null : `${parsed[1]} ${parsed[2]}`);
    const pair = from !== null && to !== null ? [from, to] as const : null;
    return {
      title: pair === null ? item.title : `${pair[0]} → ${pair[1]}`,
      pair,
      amount,
      amountToken: null,
      facts: [
        ...(amount === null ? [] : [{ icon: 'swap' as const, label: 'Paid', value: amount, ...(from === null ? {} : { token: from }) }]),
        ...(to === null ? [] : [{ icon: 'swap' as const, label: 'For', value: to, token: to }]),
        status,
        ...(reason === null ? [] : [reason]),
      ],
    };
  }

  const fill = FILL_TITLE.exec(item.title)?.[1];
  const title = SHORT_TITLES[item.title] ?? (fill === undefined ? withoutVenueName(item.title) : `${fill} filled`);
  if (item.kind === 'withdrawal') {
    const parsed = SEND_MESSAGE.exec(item.message);
    const token = item.tokens?.[0] ?? parsed?.[2] ?? null;
    const amount = item.amount ?? (parsed === null ? null : `${parsed[1]} ${parsed[2]}`);
    return {
      title,
      pair: null,
      amount,
      amountToken: token,
      facts: [
        ...(amount === null ? [] : [{ icon: 'withdraw' as const, label: 'Amount', value: amount, ...(token === null ? {} : { token }) }]),
        ...(parsed === null ? [] : [{ icon: 'withdraw' as const, label: 'To', value: parsed[3] ?? '' }]),
        status,
        ...(reason === null ? [] : [reason]),
      ],
    };
  }

  const token = item.tokens?.[0] ?? null;
  // The basics only: where it stands, the side, the size and the price. Never the event's own sentence.
  const side = item.trade?.side;
  return {
    title,
    pair: null,
    amount: item.amount ?? null,
    amountToken: token,
    facts: [
      status,
      ...(side === undefined ? [] : [{ icon: side === 'long' ? 'pump' as const : 'dump' as const, label: 'Side', value: side === 'long' ? 'Long' : 'Short' }]),
      ...(item.amount === undefined ? [] : [{
        icon: item.kind === 'trade' ? 'size' as const : 'deposit' as const,
        label: item.kind === 'trade' ? 'Size' : 'Amount',
        value: item.amount,
        ...(token === null ? {} : { token }),
      }]),
      ...(item.trade?.price === undefined ? [] : [{ icon: 'dollar' as const, label: 'Price', value: item.trade.price }]),
      ...(reason === null ? [] : [reason]),
    ],
  };
}

const FILL_TITLE = /^([A-Za-z0-9]{2,12}) fill confirmed$/u;

/**
 * The market a trade event is about, so its details can follow the live position: stored on the event,
 * or for older events read from its ticker or its title. `null` for anything that is not a trade.
 */
export function tradeSymbolOf(item: InAppNotification): string | null {
  if (item.kind !== 'trade') return null;
  return item.trade?.symbol ?? item.tokens?.[0] ?? FILL_TITLE.exec(item.title)?.[1] ?? null;
}

/**
 * Where the event stands, from its stored status (and, for a swap, its title): complete, pending,
 * failed, expired, cancelled, liquidated, or plain information.
 */
function statusOf(item: InAppNotification): { readonly label: string; readonly tone: NotificationStatusTone } {
  // Submitted long enough ago that it can no longer land: it did not, so it says so.
  if (isStalePending(item, Date.now())) return { label: 'Not confirmed', tone: 'failed' };
  if (item.status === 'liquidated') return { label: 'Liquidated', tone: 'failed' };
  if (item.status === 'cancelled') return { label: 'Cancelled', tone: 'cancelled' };
  if (item.outcome === 'error' || item.status === 'failed') {
    return { label: /expired/iu.test(item.title) ? 'Expired' : 'Failed', tone: 'failed' };
  }
  if (item.status === 'submitted') return { label: 'Pending', tone: 'pending' };
  // An accepted order is on the venue: sent, with its fills to come in History.
  if (item.status === 'accepted') return { label: 'Sent', tone: 'done' };
  if (item.status === 'confirmed' || item.status === 'settled' || item.status === 'filled') return { label: 'Complete', tone: 'done' };
  return { label: 'Info', tone: 'info' };
}

/**
 * A failure's reason in a few words, the way it reads at a glance: `Quote changed`, `You declined`, `Price
 * moved too much`. Known causes get their plain phrase; anything else keeps its first clause only (no
 * "while…", "because…", or the advice that follows), without its full stop.
 */
function shortReason(text: string): string {
  const known: readonly (readonly [RegExp, string])[] = [
    [/quote (?:changed|moved|stale|expired)/iu, 'Quote changed'],
    [/slippage|price moved/iu, 'Price moved too much'],
    [/user rejected|rejected by (?:the )?user|declined|cancell?ed by/iu, 'You declined'],
    [/blockhash|expired|took too long|did not confirm/iu, 'Took too long'],
    [/insufficient|not enough/iu, 'Not enough funds'],
    [/simulat/iu, 'Check failed before sending'],
  ];
  for (const [pattern, phrase] of known) if (pattern.test(text)) return phrase;
  const first = text.split(/[.;:]\s|\s(?:while|because|so|but|when|after|before)\s/iu)[0] ?? text;
  return first.replace(/[.\s]+$/u, '').slice(0, 40);
}
