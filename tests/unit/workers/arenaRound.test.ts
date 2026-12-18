/** @jest-environment node */
import { advance, newRound, play, viewRound } from '../../../workers/gateway/src/arenaRound';
import { phoenixMark } from '../../../workers/gateway/src/arenaPhoenix';

const start = 50_000;
const id = '0a72e8a4-b7a2-4f87-9abd-6994b5496f54';
const order = { margin: '100000000', leverage: 5 };
const pick = { action: 'move', move: 'long', id, tick: 0, sequence: 0, timing: 'start', order } as const;
function prepare() {
  const round = newRound(start - 31_000);
  advance(round, start - 30_000, { at: start - 30_000, slot: 1, price: '99000000' });
  advance(round, start - 5_001, { at: start - 5_001, slot: 2, price: '99000000' });
  return round;
}
function open(round = prepare()) {
  advance(round, start, { at: start, slot: 3, price: '100000000' });
  return round;
}

describe('Arena paper rounds', () => {
  it('locks the saved order and uses one fresh price for both preselected sides', () => {
    const round = newRound(start - 31_000);
    const order = { margin: '125000000', leverage: 9 };
    const setup = { id, action: 'setup', revision: 0, order } as const;
    const pick = { id, action: 'move', move: 'long', timing: 'start', order, sequence: 0, tick: 0 } as const;
    advance(round, start - 30_000, { at: start - 30_000, slot: 1, price: '100000000' });
    expect(play(round, 'host', setup, start - 5_001)).toBe('update');
    expect(play(round, 'guest', setup, start - 5_000)).toBe('arena_setup_locked');
    advance(round, start - 5_000, { at: start - 5_000, slot: 2, price: '101000000' });
    expect(play(round, 'host', pick, start - 5_000)).toBe('update');
    expect(play(round, 'host', { ...pick, move: 'short' }, start - 4_000)).toBe('arena_side_missed');
    expect(viewRound(round, 'guest')).toMatchObject({ pending: null, sequence: 0 });
    const guest = { ...pick, move: 'short', order: { margin: '250000000', leverage: 5 } } as const;
    expect(play(round, 'guest', guest, start - 4_000)).toBe('update');
    expect(round.host.side).toBeNull();
    advance(round, start, { at: start, slot: 3, price: '102000000' });
    expect(round.host).toMatchObject({ side: 'long', entry: '102000000', entries: 1, exposure: order });
    expect(round.guest).toMatchObject({ side: 'short', entry: '102000000', entries: 1 });
  });

  it('respects isolated margin and ranks two losses by signed PnL', () => {
    const round = prepare();
    for (const who of ['host', 'guest'] as const) {
      const terms = who === 'host' ? order : { ...order, leverage: 50 };
      expect(play(round, who, { action: 'setup', id, revision: 0, order: terms }, start - 5_001)).toBe('update');
      expect(play(round, who, { ...pick, order: terms }, start - 3_000)).toBe('update');
    }
    open(round);
    for (let tick = 1; tick <= 30; tick++) {
      const at = start + 1_000 * tick;
      advance(round, at, { at, slot: tick + 3, price: tick === 1 ? '100000000' : '95000000' });
      if (tick === 1) expect(viewRound(round, 'host').exposure).toEqual(order);
      if (tick === 2) {
        expect(viewRound(round, 'guest')).toMatchObject({ side: null, equity: '900000000' });
        expect(play(round, 'guest', { ...pick, move: 'short' }, at)).toBe('arena_side_missed');
      }
    }
    expect(viewRound(round, 'host')).toMatchObject({
      equity: '975000000', result: { outcome: 'win', opponentEquity: '900000000' },
    });
  });

  it('keeps the original side locked and the absent opponent flat through the close', () => {
    const round = prepare();
    const action = { ...pick, order: { margin: '250000000', leverage: 5 } };
    expect(play(round, 'host', action, start - 4_000)).toBe('update');
    open(round);
    expect(play(round, 'guest', action, start)).toBe('arena_side_missed');
    expect(play(round, 'host', { ...action, move: 'short' }, start + 999)).toBe('arena_side_missed');
    for (let tick = 1; tick <= 30; tick++) {
      const at = start + tick * 1_000;
      advance(round, at, { at, slot: tick + 3, price: tick < 30 ? '101000000' : '102000000' });
      if (tick < 30) {
        expect(viewRound(round, 'host')).toMatchObject({ side: 'long', entries: 1 });
        expect(viewRound(round, 'guest')).toMatchObject({ side: null, entries: 0, result: null });
      }
    }
    expect(viewRound(round, 'host')).toMatchObject({
      side: null, equity: '1025000000', result: { outcome: 'win', opponentEquity: '1000000000' },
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
    expect(play(round, 'guest', pick, start + 1_000)).toBe('arena_side_missed');
    play(round, 'host', { action: 'forfeit', id }, start + 1_010);
    expect(viewRound(round, 'guest').result).toMatchObject({ outcome: 'win', reason: 'forfeit' });
    expect(play(round, 'guest', { action: 'forfeit', id }, start + 1_020)).toBe('arena_round_changed');
  });

  it('reads exact decimal micro prices and rejects stale market slots', () => {
    const frame = (slot: number) => JSON.stringify({
      channel: 'marketStatsV2', slot,
      stats: [{ symbol: 'BTC', markPriceSlot: 12, markPrice: '90122.12345678', timestamp: 50 }],
    });
    expect(phoenixMark(frame(13), start)?.price).toBe('90122123456');
    expect(phoenixMark(frame(13).replace('BTC', 'SOL'), start)).toBeNull();
    expect(phoenixMark(frame(14), start)?.slot).toBe(14);
    expect(phoenixMark(frame(11), start)).toBeNull();
    expect(phoenixMark(frame(19), start)).toBeNull();
    expect(phoenixMark(frame(13), start + 5_000)).toBeNull();
  });
});
