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
    const poll = () => {
      const now = projectedTime(sample, performance.now());
      setObserved(previous => Math.max(previous, now));
      const left = deadline - now;
      if (left > 0) timer = setTimeout(poll, left % 1_000 || 1_000);
    };
    poll();
    return () => clearTimeout(timer);
  }, [active, deadline, focused, sample]);
  return Math.max(observed, sample?.now ?? server, server);
}
