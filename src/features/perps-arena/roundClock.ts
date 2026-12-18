import { openingPhase, ROUND_SECONDS, SETUP_SECONDS, SIDE_SECONDS } from '@/integrations/perps-arena/game';

export type ClockSample = { now: number; received: number };

export function sampleClock(server: number, sent: number, received: number): ClockSample {
  // Use half the observed trip, bounded so a retried request cannot skip the count-in.
  return { now: server + Math.min(350, Math.max(0, Math.round((received - sent) / 2))), received };
}

export function projectedTime(sample: ClockSample, at: number) {
  return sample.now + Math.max(0, Math.floor(at - sample.received));
}

/** Align one normal status request to the opening. No extra timer or move is needed. */
export function roundPollDelay(start: number | null, now: number, tripMs: number, locked: boolean) {
  const remaining = start === null ? 0 : start - now;
  const interval = remaining > (SIDE_SECONDS + 1) * 1_000 ? 1_000 : 500;
  const delay = Math.max(100, interval - tripMs);
  return locked && remaining > 0 ? Math.min(delay, remaining + 100) : delay;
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
