/** @jest-environment node */
import { advance, newRound, play, viewRound } from '../../../workers/gateway/src/arenaRound';
import { phoenixMark } from '../../../workers/gateway/src/arenaPhoenix';

const start = 50_000;
const id = '0a72e8a4-b7a2-4f87-9abd-6994b5496f54';
function open() {
  const round = newRound(start - 4_000);
  advance(round, start - 3_000, { at: start - 3_000, slot: 1, price: '99000000' });
  advance(round, start, { at: start, slot: 2, price: '100000000' });
  return round;
}

describe('Arena paper rounds', () => {
  it('fills both players on the next mark and reveals the opponent only at the close', () => {
    const round = open();
    const action = { action: 'move', move: 'long', id, tick: 0, sequence: 0 } as const;
    expect(play(round, 'host', action, start + 1)).toBe('update');
    expect(play(round, 'host', action, start + 2)).toBe('arena_move_rejected');
    expect(viewRound(round, 'guest')).toMatchObject({ pending: null, result: null, side: null });
    expect(play(round, 'guest', { ...action, move: 'short' }, start + 999)).toBe('update');
    for (let tick = 1; tick <= 30; tick++) {
      const at = start + tick * 1_000;
      advance(round, at, { at, slot: tick + 2, price: tick < 30 ? '101000000' : '102000000' });
      if (tick < 30) expect(viewRound(round, 'guest').result).toBeNull();
    }
    expect(viewRound(round, 'host')).toMatchObject({
      side: null, equity: '1495049504', result: { outcome: 'win', opponentEquity: '504950496' },
    });
    expect(play(round, 'guest', { action: 'rematch', id }, start + 45_000)).toBe('arena_round_changed');
  });

  it('voids a stale shared feed even when both players are away', () => {
    const round = open();
    expect(advance(round, start + 1_000, { at: start, slot: 2, price: '100000000' })).toBe(false);
    advance(round, start + 3_000);
    expect(viewRound(round, 'host').result?.outcome).toBe('void');
    expect(viewRound(round, 'guest').result?.outcome).toBe('void');
  });

  it('rejects stale input and makes an explicit forfeit terminal', () => {
    const round = open();
    const action = { action: 'move', move: 'long', id, tick: 0, sequence: 0 } as const;
    expect(play(round, 'guest', action, start + 1_000)).toBe('arena_move_rejected');
    play(round, 'host', { action: 'forfeit', id }, start + 1_010);
    expect(viewRound(round, 'guest').result).toMatchObject({ outcome: 'win', reason: 'forfeit' });
    expect(play(round, 'guest', { action: 'forfeit', id }, start + 1_020)).toBe('arena_round_changed');
  });

  it('reads exact decimal micro prices and rejects stale market slots', () => {
    const frame = (slot: number) => JSON.stringify({
      channel: 'marketStatsV2', slot,
      stats: [{ symbol: 'SOL', markPriceSlot: 12, markPrice: '122.12345678', timestamp: 50 }],
    });
    expect(phoenixMark(frame(13), start)?.price).toBe('122123456');
    expect(phoenixMark(frame(19), start)).toBeNull();
    expect(phoenixMark(frame(13), start + 5_000)).toBeNull();
  });
});
