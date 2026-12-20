import { useEffect, useLayoutEffect, useState } from 'react';

import { ROUND_SECONDS, SIDE_SECONDS } from '@/integrations/perps-arena/game';
import { useAppActive } from '@/navigation/useAppActive';
import { useIsFocused } from 'expo-router';

import { projectedTime, type ClockSample } from '../roundClock';

/** Bounded clock polling. Read the absolute deadline at each boundary, never decrement a counter. */
export function useRoundTime(sample: ClockSample | undefined, server: number, start: number | null, until?: number) {
  const [observed, setObserved] = useState(server);
  const focused = useIsFocused();
  const active = useAppActive();
  const deadline = until ?? (start === null ? null : start + ROUND_SECONDS * 1_000);
  // Once the picker appears, keep one monotonic deadline. A slower status
  // response must not postpone zero or reveal the picker again after entry.
  const [pin, setPin] = useState<{ start: number; clock: ClockSample } | null>(null);
  const pinning = active && focused && start !== null && until === undefined &&
    sample !== undefined && sample.now >= start - SIDE_SECONDS * 1_000 && server < start;
  useLayoutEffect(() => {
    if (!pinning) {
      if (pin) setPin(null);
    } else if (pin?.start !== start) {
      setPin({ start, clock: sample });
    }
  }, [pin, pinning, sample, start]);
  const clock = pinning && pin?.start === start ? pin.clock : sample;
  const opensAt = start !== null && clock ? clock.received + start - clock.now : null;
  useEffect(() => {
    if (!active || !focused || !clock || deadline === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (initial = false) => {
      const now = projectedTime(clock, performance.now());
      const left = deadline - now;
      // The response already rendered sample.now. Only render again on a second boundary.
      if (!initial || Math.ceil(left / 1_000) !== Math.ceil((deadline - clock.now) / 1_000)) {
        setObserved(previous => Math.max(previous, now));
      }
      if (left > 0) timer = setTimeout(() => poll(), left % 1_000 || 1_000);
    };
    poll(true);
    return () => clearTimeout(timer);
  }, [active, clock, deadline, focused]);
  const now = Math.max(observed, clock ? projectedTime(clock, performance.now()) : server, server);
  return { now, opensAt };
}
