import { useEffect, useState } from 'react';

import { ROUND_SECONDS } from '@/integrations/perps-arena/game';
import { useAppActive } from '@/navigation/useAppActive';
import { useIsFocused } from 'expo-router';

import { projectedTime, type ClockSample } from '../roundClock';

/** Bounded clock polling. Read the absolute deadline at each boundary, never decrement a counter. */
export function useRoundTime(sample: ClockSample | undefined, server: number, start: number | null, until?: number) {
  const [observed, setObserved] = useState(server);
  const focused = useIsFocused();
  const active = useAppActive();
  const deadline = until ?? (start === null ? null : start + ROUND_SECONDS * 1_000);
  useEffect(() => {
    if (!active || !focused || !sample || deadline === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (initial = false) => {
      const now = projectedTime(sample, performance.now());
      const left = deadline - now;
      // The response already rendered sample.now. Only render again on a second boundary.
      if (!initial || Math.ceil(left / 1_000) !== Math.ceil((deadline - sample.now) / 1_000)) {
        setObserved(previous => Math.max(previous, now));
      }
      if (left > 0) timer = setTimeout(() => poll(), left % 1_000 || 1_000);
    };
    poll(true);
    return () => clearTimeout(timer);
  }, [active, deadline, focused, sample]);
  return Math.max(observed, sample?.now ?? server, server);
}
