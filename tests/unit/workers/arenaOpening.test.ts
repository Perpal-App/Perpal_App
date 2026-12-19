/** @jest-environment node */
import { ArenaOpening, openingWait } from '../../../workers/gateway/src/arenaOpening';
import type { ArenaLobby } from '../../../src/integrations/perps-arena/protocol';

const lobby = (now: number, sequence = 1): ArenaLobby => ({
  now, network: 'devnet', waiting: { '1': 0, '2': 0, '5': 0, '10': 0 },
  seat: {
    id: 'round', phase: 'game', stake: '1', expiresAt: 90_000, record: 'pending',
    funding: {
      phase: 'playing', reviewed: false, quote: null, moveHash: null,
      payout: null, slot: null, usdc: null, lamports: null, cost: null, issue: null,
    },
    game: {
      sequence, startsAt: 30_000, prices: [], atStart: true, result: null, entries: 0,
      side: null, pending: 'long', entry: null, equity: '1000000000',
      setup: { revision: 0, order: { margin: '100000000', leverage: 5 } },
    },
  },
});

describe('Phoenix opening notification', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('holds only the boundary read of a PER-confirmed side with no price yet', () => {
    expect(openingWait(lobby(29_799))).toBeNull();
    expect(openingWait(lobby(29_990, 0))).toBeNull();
    expect(openingWait(lobby(29_900))).toEqual({ id: 'round', ms: 600 });
    expect(openingWait(lobby(30_500))).toBeNull();
    const received = lobby(30_010);
    if (received.seat?.phase === 'game') received.seat.game.prices.push('90000000000');
    expect(openingWait(received)).toBeNull();
  });

  it('wakes both phones from the same match and releases the bounded fallback on a gap', async () => {
    jest.useFakeTimers();
    const opening = new ArenaOpening();
    const woke = jest.fn();
    const a = opening.wait('round', 500).then(woke);
    const b = opening.wait('round', 500).then(woke);
    const other = opening.wait('another', 500).then(woke);
    opening.publish('round');
    await Promise.all([a,b]);
    expect(woke).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(1);
    jest.advanceTimersByTime(500);
    await other;
    expect(woke).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });
});
