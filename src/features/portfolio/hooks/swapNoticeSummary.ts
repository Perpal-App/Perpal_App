/**
 * What a submitted swap paid, kept in memory by its signature until the recovery that confirms it
 * publishes the notification, so the event can show the amount and the pair's logos. Bounded: a
 * handful of swaps at most are ever in flight, and each is taken once.
 */
type SwapNoticeSummary = { readonly amount: string; readonly tokens: readonly string[] };

const summaries = new Map<string, SwapNoticeSummary>();
const LIMIT = 8;

export function rememberSwapNotice(signature: string, summary: SwapNoticeSummary): void {
  summaries.set(signature, summary);
  while (summaries.size > LIMIT) summaries.delete(summaries.keys().next().value as string);
}

/** The summary for a swap's notification, or nothing; read (not removed) so every status can use it. */
export function swapNotice(signature: string | null): Partial<SwapNoticeSummary> {
  return (signature === null ? undefined : summaries.get(signature)) ?? {};
}
