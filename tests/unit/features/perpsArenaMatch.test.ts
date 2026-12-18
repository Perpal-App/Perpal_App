/** @jest-environment node */
import { markBars, markSeries } from '../../../src/features/perps-arena/markSeries';
import { isGameView, liquidationMark, moveWindow } from '../../../src/integrations/perps-arena/game';
import { parseArenaRequest } from '../../../src/integrations/perps-arena/protocol';

const id = '0a72e8a4-b7a2-4f87-9abd-6994b5496f54';
const order = { margin: '150000001', leverage: 10 };
const open = { action: 'move', id, sequence: 0, tick: 2, move: 'long', order };

describe('Perps Arena order ticket', () => {
  it('shows the first whole microdollar mark that exhausts either side’s isolated margin', () => {
    expect(liquidationMark('100000001', 'long', 50)).toBe('98000000');
    expect(liquidationMark('100000001', 'short', 50)).toBe('102000002');
    expect(liquidationMark('55000000', 'long', 1)).toBe('0');
  });

  it('accepts exact micro amounts at 1–50× only on entry', () => {
    expect(parseArenaRequest(open)).toEqual(open);
    for (const leverage of [1, 50]) {
      const req = { ...open, move: 'short', order: { margin: '1', leverage } };
      expect(parseArenaRequest(req)).toEqual(req);
    }
    for (const leverage of [0, -1, 1.5, '5', 51]) {
      expect(parseArenaRequest({ ...open, order: { ...order, leverage } })).toBeNull();
    }
    for (const margin of ['0', '-1', '01', '0.1', '18446744073709551616', 1000]) {
      expect(parseArenaRequest({ ...open, order: { ...order, margin } })).toBeNull();
    }
    for (const move of ['close', 'reverse', 'forfeit']) {
      expect(parseArenaRequest({ ...open, move })).toBeNull();
    }
  });

  it('keeps the 30s close independent of the number of marks', () => {
    const game = {
      prices: ['55000000', '55010000', '55000000'], ticks: [0, 2, 30],
      startsAt: 1_000, side: null, entry: null, entries: 1, equity: '999000000', sequence: 1,
      pending: null, result: {
        outcome: 'win', opponentEquity: '998000000', reason: 'time', until: 46_000,
        requested: false, invited: false,
      },
    };
    expect(isGameView(game)).toBe(true);
    expect(isGameView({ ...game, ticks: [0, 2, 29] })).toBe(false);
    expect(isGameView({ ...game, ticks: [0, 0, 30] })).toBe(false);
    expect(isGameView({ ...game, ranges: [] })).toBe(false);
    expect(moveWindow(1_000, 31, 31_000)).toBeNull();
  });
});

describe('Phoenix one-second chart', () => {
  it.each([216, 256, 283, 315, 334])('keeps adjacent candles and the endpoint within %i points', width => {
    const prices = ['100', '103', '103', '99', '100'];
    const ranges = prices.map((p, i) => i === 1 ? { low: '98', high: '104' } : { low: p, high: p });
    const { points } = markSeries(prices, [0, 1, 2, 4, 30], width, 140, 12, ranges);
    const bars = markBars(points);
    expect(points[0]?.x).toBe(12);
    expect(points.at(-1)?.x).toBeCloseTo(width - 12);
    expect(points.every(p => p.top >= 12 && p.bottom <= 128)).toBe(true);
    expect(bars[1]?.change).toBe(1);
    expect(bars[1]!.top).toBeLessThan(bars[1]!.y);
    expect(bars[1]!.bottom).toBeGreaterThan(points[0]!.y);
    expect(bars[2]?.height).toBe(0);
    expect(bars[3]?.height).toBe(0);
    expect(points[3]?.adjacent).toBe(false);
  });
});
