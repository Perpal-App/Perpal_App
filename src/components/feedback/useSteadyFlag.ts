import { useEffect, useState } from 'react';

/**
 * A boolean that only changes once its source has held for a while, for status lines that sit in the
 * layout ("Activity may be out of date").
 *
 * A polled feed flips between `stale` and `ready` every few seconds when the venue rate-limits, and a
 * line that mounts and unmounts on each flip pushes everything under it up and down: the screen
 * jitters. This turns on after `showAfterMs` of the source being true (0 for a real failure, which
 * the reader must see at once) and off after `hideAfterMs` of it being false, so the line appears at
 * most once per outage. The timer is a debounce, cleared on every change.
 */
export function useSteadyFlag(
  source: boolean,
  { hideAfterMs, showAfterMs }: { readonly hideAfterMs: number; readonly showAfterMs: number },
): boolean {
  const [steady, setSteady] = useState(source && showAfterMs === 0);
  useEffect(() => {
    if (source === steady) return undefined;
    const delay = source ? showAfterMs : hideAfterMs;
    if (delay === 0) {
      setSteady(source);
      return undefined;
    }
    const timer = setTimeout(() => setSteady(source), delay);
    return () => clearTimeout(timer);
  }, [hideAfterMs, showAfterMs, source, steady]);
  return steady;
}
