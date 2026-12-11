import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, type EffectCallback } from 'react';

import { motion } from '@/theme/tokens';

/** Just past a pushed screen's fade and zoom (`motion.screen.push`), so the work lands after the frames. */
const SETTLE_MS = motion.screen.push.fadeMs + 40;

/**
 * `useFocusEffect`, but on a return to the screen (a pushed screen popped off it) the effect starts once
 * the pop has finished, not on its first frame. Refreshes that start on focus (fetches, feeds, polls) then
 * never set state, and redraw the screen, while it is still fading back in, which is what made going back
 * stutter. The first focus runs at once, so a screen's first load is never held. Cleanup cancels a wait
 * that has not started yet.
 */
export function useSettledFocusEffect(effect: EffectCallback, enabled = true): void {
  const focusedBefore = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!enabled) return undefined;
    if (!focusedBefore.current) {
      focusedBefore.current = true;
      return effect();
    }
    let cleanup: ReturnType<EffectCallback>;
    let started = false;
    const timer = setTimeout(() => {
      started = true;
      cleanup = effect();
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      if (started && typeof cleanup === 'function') cleanup();
    };
  }, [effect, enabled]));
}
