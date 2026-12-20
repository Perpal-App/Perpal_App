import { openingPhase, ROUND_SECONDS, SETUP_SECONDS, SIDE_SECONDS } from '@/integrations/perps-arena/game';

export type ClockSample = { now: number; received: number };

export function sampleClock(server: number, sent: number, received: number, openingWaitMs = 0): ClockSample {
  // Use half the observed trip, bounded so a retried request cannot skip the count-in.
  return { now: server + Math.min(350, Math.max(0, Math.round((received - sent - openingWaitMs) / 2))), received };
}

export function projectedTime(sample: ClockSample, at: number) {
  return sample.now + Math.max(0, Math.floor(at - sample.received));
}

/** Aim the regular status request at the first price boundary for either player.
 * Never start an overlapping request or use this timer to place an order. */
export function roundPollDelay(start: number | null, now: number, tripMs: number, awaitingMark: boolean) {
  const remaining = start === null ? 0 : start - now;
  const interval = remaining > (SIDE_SECONDS + 1) * 1_000 ? 1_000 : 500;
  const delay = Math.max(100, interval - tripMs);
  if (!awaitingMark || start === null) return delay;
  if (remaining > 0) {
    const outbound = Math.min(350, Math.max(0, Math.round(tripMs / 2)));
    return Math.min(delay, Math.max(50, remaining - outbound));
  }
  // A response crossing zero may have been sampled just before the mark.
  return remaining > -500 ? Math.min(delay, 150) : delay;
}

export function roundClock(startsAt: number | null, now: number) {
  const elapsed = startsAt === null ? null : Math.floor((now - startsAt) / 1_000);
  const setup = elapsed === null ? 0 : Math.min(SETUP_SECONDS, Math.max(0, -elapsed));
  const seconds = Math.max(0, ROUND_SECONDS - Math.max(0, elapsed ?? 0));
  const phase = openingPhase(startsAt, now);
  const clock = phase === 'waiting' ? 'Preparing' : phase === 'setup' ? 'Setup · ' + (setup - SIDE_SECONDS) + 's'
    : phase === 'side' ? 'Starts in ' + setup + 's' : seconds + 's';
  return { elapsed, setup, seconds, clock, phase, countdown: setup > 0 && setup <= 3 };
}
