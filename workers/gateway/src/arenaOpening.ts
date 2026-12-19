import type { ArenaLobby } from '../../../src/integrations/perps-arena/protocol';

// One bounded, read-only wait per locked player. No execution or signing is
// driven by this timer. The normal status loop recovers on disconnect.
export function openingWait(lobby: ArenaLobby) {
  const seat = lobby.seat;
  if (seat?.phase !== 'game' || seat.funding?.phase !== 'playing' ||
      !seat.game.atStart || seat.game.sequence !== 1 || seat.game.result ||
      !seat.game.startsAt || seat.game.prices.length ||
      seat.game.candles?.some(bar => bar.timeMs >= seat.game.startsAt!)) return null;
  const remaining = seat.game.startsAt - lobby.now;
  if (remaining > 200 || remaining <= -500) return null;
  return { id: seat.id, ms: remaining + 500 };
}

export class ArenaOpening {
  private readonly listeners = new Map<string, Set<() => void>>();

  wait(id: string, ms: number) {
    const waiting = this.listeners.get(id) ?? new Set<() => void>();
    if (waiting.size >= 2) return Promise.resolve();
    this.listeners.set(id, waiting);
    return new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        waiting.delete(finish);
        if (!waiting.size) this.listeners.delete(id);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      waiting.add(finish);
    });
  }

  publish(id: string) {
    this.listeners.get(id)?.forEach(finish => finish());
  }
}
