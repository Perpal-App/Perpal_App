import * as Application from 'expo-application';
import { randomUUID } from 'expo-crypto';

import type { ArenaLobby, ArenaRequest } from '@/integrations/perps-arena/protocol';

type Timing = {
  scheduled: boolean;
  id: string;
  sequence: number;
  started: number;
  dispatched?: number;
  received?: number;
  admitted?: number;
};

// Keep the round ID only for local correlation. The normal app telemetry queue is
// mainnet-only, so devnet timings stay on the development device.
export class MoveTiming {
  private current: Timing | undefined;

  begin(move: Extract<ArenaRequest, { action: 'move' }>) {
    if (__DEV__) this.current = {
      id: move.id, sequence: move.sequence, scheduled: move.timing === 'start', started: performance.now(),
    };
  }

  dispatch(at: number) {
    if (this.current) this.current.dispatched = at;
  }

  observe({ seat }: ArenaLobby, at: number) {
    const t = this.current;
    if (!t) return;
    t.received ??= at;
    if (seat?.phase !== 'game' || seat.id !== t.id || seat.game.result) return this.finish('cancelled');
    if (seat.game.sequence > t.sequence) {
      t.admitted ??= at;
      if (!seat.game.pending) this.finish('ok', at);
    } else if (!seat.game.pending) {
      this.finish('error');
    }
  }

  finish(outcome: 'ok' | 'error' | 'cancelled', filled?: number) {
    const t = this.current;
    this.current = undefined;
    if (!t || typeof requestIdleCallback !== 'function') return;
    requestIdleCallback(() => {
      const traceId = randomUUID();
      const span = (operation: string, start?: number, end?: number) => {
        if (start === undefined || end === undefined) return;
        console.info('[Perpal Arena timing]', {
          traceId, spanId: randomUUID(), network: 'devnet', deviceClass: 'unknown',
          release: Application.nativeBuildVersion ?? 'development', operation, outcome,
          ...(outcome === 'ok' ? {} : { errorCode: 'arena_move_unconfirmed' }),
          durationMs: Math.max(0, Math.round(end - start)),
        });
      };
      span('arena.tap_to_dispatch', t.started, t.dispatched);
      span('arena.dispatch_to_gateway', t.dispatched, t.received);
      span('arena.dispatch_to_observed_per_ack', t.dispatched, t.admitted);
      span(t.scheduled ? 'arena.pick_to_observed_fill' : 'arena.tap_to_observed_fill', t.started, filled);
    });
  }
}
