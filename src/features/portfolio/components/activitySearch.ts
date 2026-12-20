import {
  activityDateTime,
  activityDayLabel,
} from '@/features/portfolio/components/activityFormat';
import type { ActivityItem, ActivityKind } from '@/features/portfolio/components/activityItems';
import { activityState } from '@/features/portfolio/components/activityTone';

/** The words a reader uses for each kind, beyond its title: "send" finds "Sent", "deposit" a receive. */
const KIND_WORDS: Readonly<Record<ActivityKind, string>> = {
  arena: 'arena perps match game games duel pvp bet stake',
  trade: 'trade trades order long short',
  funding: 'deposit deposits deposited receive received',
  withdrawal: 'send sent withdraw withdrawal withdrew',
  swap: 'swap swaps swapped exchange',
  transfer: 'move moved transfer',
};

/**
 * Whether an event answers the history's search: what happened (its plain title and the words for its
 * kind), where it stands (failed, pending, confirmed), the token, the wallet, the market, the amount
 * (with or without grouping commas), a pasted address or transaction hash, and the day ("today", "sep 28"). Every word of the query must
 * match, so "sol failed" finds the failed SOL sends. A blank query matches everything.
 */
export function activityQueryMatcher(query: string): (item: ActivityItem) => boolean {
  const words = normalize(query).split(/\s+/u).filter((word) => word.length > 0);
  if (words.length === 0) return () => true;
  return (item) => {
    const haystack = searchText(item);
    return words.every((word) => haystack.includes(word));
  };
}

/** Built once per event, not per keystroke: date formatting is the costly part. */
const cache = new WeakMap<ActivityItem, string>();

function searchText(item: ActivityItem): string {
  const cached = cache.get(item);
  if (cached !== undefined) return cached;
  const text = buildSearchText(item);
  cache.set(item, text);
  return text;
}

function buildSearchText(item: ActivityItem): string {
  const state = activityState(item);
  return normalize([
    state.title,
    item.title,
    KIND_WORDS[item.kind],
    state.status,
    item.arenaResult === 'win' ? 'won winnings payout' : item.arenaResult === 'loss' ? 'lost' : '',
    item.value ?? '',
    item.detail ?? '',
    ...item.facts.flatMap((fact) => [fact.value, fact.copy ?? '']),
    activityDayLabel(item.createdAtMs),
    activityDateTime(item.createdAtMs),
  ].join(' '));
}

/** Lower case, no grouping commas or signs, so "12052" finds "−12,052.41" and "$5" finds "+$5". */
function normalize(value: string): string {
  return value.toLowerCase().replace(/[,+\u2212]/gu, '').replace(/(^|\s)-/gu, '$1');
}
