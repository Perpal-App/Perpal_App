import { useEffect, useSyncExternalStore } from 'react';

/**
 * Takes the floating tab bar away while a card that lives inside a screen is open (the TP/SL card on
 * Portfolio), so the bar never covers its fields or its action. A count, so two holders never fight:
 * the bar returns when the last one lets go. The bar leaves and returns on its own dismiss spring.
 */
let holds = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read() {
  return holds > 0;
}

/** Whether something is holding the tab bar away. */
export function useTabBarHeld(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

/** Holds the tab bar away while `active` is true. */
export function useHoldTabBar(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    holds += 1;
    emit();
    return () => {
      holds -= 1;
      emit();
    };
  }, [active]);
}
