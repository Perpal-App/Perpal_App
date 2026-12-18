import { ROUND_SECONDS, SETUP_SECONDS } from '@/integrations/perps-arena/game';

export type ClockSample = { now: number; received: number };

export function sampleClock(server: number, sent: number, received: number): ClockSample {
  // Use half the observed trip, bounded so a retried request cannot skip the count-in.
  return { now: server + Math.min(350, Math.max(0, Math.round((received - sent) / 2))), received };
}

export function projectedTime(sample: ClockSample, at: number) {
  return sample.now + Math.max(0, Math.floor(at - sample.received));
}

export function roundClock(startsAt: number | null, now: number) {
  const elapsed = startsAt === null ? null : Math.floor((now - startsAt) / 1_000);
  const setup = elapsed === null ? 0 : Math.min(SETUP_SECONDS, Math.max(0, -elapsed));
  const seconds = Math.max(0, ROUND_SECONDS - Math.max(0, elapsed ?? 0));
  const clock = elapsed === null ? 'Preparing' : setup ? 'Starts in ' + setup + 's' : seconds + 's';
  return { elapsed, setup, seconds, clock, countdown: setup > 0 && setup <= 3 };
}
