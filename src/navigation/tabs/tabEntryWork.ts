import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { recordClientTelemetry } from '@/integrations/observability/clientTelemetry';
import { useLaunchMotion } from '@/navigation/LaunchTransition';
import { usePushLanded } from '@/navigation/usePushLanded';

export const TabEntryReady = createContext(true);

let entryRequestedAt: number | null = null;

export function markTabEntryRequested(): void {
  entryRequestedAt = performance.now();
}

/** The shell renders immediately. Only its automatic background work waits for entry. */
export function useTabEntryWork() {
  const launchFinished = useLaunchMotion().phase === 'finished';
  const landed = usePushLanded();
  const reduceMotion = useReducedMotion();
  const mountedAt = useRef(performance.now());
  const firstLayout = useRef<{ at: number; requestedAt: number | null } | null>(null);
  const [laidOut, setLaidOut] = useState(false);
  const [ready, setReady] = useState(false);

  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    if (firstLayout.current !== null || nativeEvent.layout.width <= 0 || nativeEvent.layout.height <= 0) return;
    firstLayout.current = { at: performance.now(), requestedAt: entryRequestedAt };
    entryRequestedAt = null;
    setLaidOut(true);
  }, []);

  useEffect(() => {
    if (ready || !laidOut || !launchFinished) return;
    const layout = firstLayout.current;
    if (layout === null || (layout.requestedAt !== null && !reduceMotion && !landed)) return;
    const idle = requestIdleCallback(() => {
      const operation = layout.requestedAt === null ? 'startup.tabs_layout' : 'startup.entry_to_tabs_layout';
      const durationMs = Math.round(layout.at - (layout.requestedAt ?? mountedAt.current));
      setReady(true);
      if (__DEV__) console.info('[Perpal startup]', { operation, durationMs });
      recordClientTelemetry({ operation, durationMs, outcome: 'ok' });
    }, { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }, [landed, laidOut, launchFinished, ready, reduceMotion]);

  return { onLayout, ready };
}
