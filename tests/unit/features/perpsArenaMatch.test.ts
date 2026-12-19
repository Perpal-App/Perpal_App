/** @jest-environment node */
import { arenaCandles, chartCandle, signedPnl } from '../../../src/features/perps-arena/markSeries';
import { projectedTime, roundClock, roundPollDelay, sampleClock } from '../../../src/features/perps-arena/roundClock';
import { buildChartSeries } from '../../../src/features/trade/components/chart/chartSeries';
import { recordCandle, type CandleTape } from '../../../workers/gateway/src/arenaCandles';
import { type GameView, isGameView, liquidationMark, paperPnl } from '../../../src/integrations/perps-arena/game';
import { parseArenaRequest } from '../../../src/integrations/perps-arena/protocol';

const id = '0a72e8a4-b7a2-4f87-9abd-6994b5496f54';
const order = { margin: '150000001', leverage: 10 };
const open = { action: 'move', id, sequence: 0, tick: 0, timing: 'start', move: 'long', order };

describe('Perps Arena order ticket', () => {
  it('requires explicit terms on a private pick and rejects malformed deadlines', () => {
    const setup = { action: 'setup', id, revision: 1, order };
    expect(parseArenaRequest(setup)).toEqual(setup);
    expect(parseArenaRequest({ ...setup, revision: -1 })).toBeNull();
    const pick = { ...open, timing: 'start', tick: 0 };
    expect(parseArenaRequest(pick)).toEqual(pick);
    for (const change of [{ move: 'close' }, { timing: 'now' }, { sequence: 1 }, { tick: 1 },
      { extra: true }, { order: undefined }]) {
      expect(parseArenaRequest({ ...pick, ...change })).toBeNull();
    }
  });

  it('rejects legacy trades, next-mark packets and changes to a locked pick', () => {
    const legacy = { action: 'move', id, sequence: 0, tick: 0 };
    for (const move of ['long', 'short', 'close', 'reverse']) {
      expect(parseArenaRequest({ ...legacy, move })).toBeNull();
      expect(parseArenaRequest({ ...legacy, move, order })).toBeNull();
      expect(parseArenaRequest({ ...legacy, move, timing: 'next', tick: 1 })).toBeNull();
      expect(parseArenaRequest({ ...open, move, timing: 'next' })).toBeNull();
      expect(parseArenaRequest({ ...open, move, sequence: 1 })).toBeNull();
    }
  });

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
    const active = { ...game, ticks: [0, 1, 2], result: null };
    expect(isGameView(active)).toBe(true);
    expect(isGameView({ ...active, entries: 2, sequence: 2 })).toBe(false);
    expect(isGameView({ ...active, pending: 'reverse' })).toBe(false);
    expect(isGameView({ ...game, entries: 2, sequence: 4 })).toBe(true);
  });
});

describe('Arena clock and scores', () => {
  it('aligns a single poll to zero and leaves headroom for actions under the per-minute limit', () => {
    expect(roundPollDelay(30_000, 29_950, 200, true)).toBe(50);
    expect(roundPollDelay(30_000, 29_700, 200, true)).toBe(200);
    expect(roundPollDelay(30_000, 30_050, 200, true)).toBe(150);
    expect(roundPollDelay(30_000, 29_950, 200, false)).toBe(300);
    let polls = 0;
    for (let now = 0; now < 60_000;) {
      now += roundPollDelay(30_000, now, 200, now < 30_500) + 200;
      polls++;
    }
    expect(polls).toBeLessThan(100);
  });

  it('locks setup after 25 seconds and switches from side choice to live exactly at zero', () => {
    expect(roundClock(null, 0).phase).toBe('waiting');
    expect(roundClock(40_000, 10_000)).toMatchObject({ clock: 'Setup · 25s', phase: 'setup' });
    expect(roundClock(40_000, 34_999).phase).toBe('setup');
    expect(roundClock(40_000, 35_000)).toMatchObject({ setup: 5, phase: 'side' });
    expect(roundClock(40_000, 39_999)).toMatchObject({ setup: 1, phase: 'side' });
    expect(roundClock(40_000, 40_000)).toMatchObject({ seconds: 30, phase: 'live' });
  });

  it('keeps the setup separate and starts immediately at the common deadline', () => {
    const start = 40_000;
    expect(roundClock(start, 10_000).setup).toBe(30);
    expect(roundClock(start, 25_000).setup).toBe(15);
    expect(roundClock(start, 36_999).countdown).toBe(false);
    for (const i of [3, 2, 1]) {
      expect(roundClock(start, start - i * 1_000)).toMatchObject({ setup: i, countdown: true, seconds: 30 });
    }
    expect(roundClock(start, start)).toMatchObject({ countdown: false, seconds: 30, elapsed: 0 });
    expect(roundClock(start, start + 30_000).seconds).toBe(0);
  });

  it('advances on monotonic time through slow polls, sleep and retries', () => {
    const sample = sampleClock(24_600, 100, 500);
    expect(projectedTime(sample, 700)).toBe(25_000);
    expect(roundClock(25_000, projectedTime(sample, 5_700)).seconds).toBe(25);
    expect(roundClock(25_000, projectedTime(sample, 60_000)).seconds).toBe(0);
    expect(sampleClock(30_000, 100, 800, 500).now).toBe(30_100);
    expect(sampleClock(10_000, 5, 5_005).now).toBe(10_350);
  });

  it('shows scores to the cent, a sub-cent score as flat', () => {
    expect(signedPnl(paperPnl('999226429'))).toBe('−$0.77');
    expect(signedPnl(paperPnl('1000005000'))).toBe('+$0.01');
    expect(signedPnl(paperPnl('1000000001'))).toBe('$0.00');
    expect(signedPnl(paperPnl('1000000000'))).toBe('$0.00');
  });
});

describe('Phoenix one-second chart', () => {
  it('discards warm-up quotes and preserves the shared entry across late and revised samples', () => {
    const bar = (timeMs: number, close: string) => ({ timeMs, close, open: close, high: close, low: close });
    const match: GameView = {
      startsAt: 30_000, prices: [], candles: [bar(29_000, '88000000000')], equity: '1000000000',
      entries: 0, entry: null, pending: null, side: null, sequence: 0, result: null,
    };
    expect(arenaCandles(match)).toEqual([]);
    match.candles!.push(bar(32_000, '90000000000'));
    expect(arenaCandles(match)).toEqual([bar(32_000, '90000000000')]);
    match.prices = ['89900000000'];
    match.ticks = [2];
    match.candles!.push(bar(33_000, '90100000000'));
    expect(arenaCandles(match)).toEqual([bar(32_000, '89900000000'), bar(33_000, '90100000000')]);
    expect(arenaCandles({ ...match, startsAt: null })).toEqual([]);
  });

  it.each([216, 256, 283, 315, 334])('shares Market Details geometry at %i points', width => {
    const tape: CandleTape = {};
    const draw = () => buildChartSeries({
      mode: 'candle', range: 'LIVE', candles: tape.candles!.map(chartCandle), live: null, ticks: [],
      liveAt: 0, width, height: 148, fixedSeconds: true, insets: { left: 0, right: 72, top: 12, bottom: 12 },
    })!;
    recordCandle(tape, { price: '90000000000', at: 10_000, slot: 1 });
    expect(draw().xs).toHaveLength(1);
    recordCandle(tape, { price: '90003000000', at: 11_000, slot: 2 });
    recordCandle(tape, { price: '90001000000', at: 11_250, slot: 3 });
    expect(recordCandle(tape, { price: '90000000000', at: 11_050, slot: 4 })).toBe(false);
    recordCandle(tape, { price: '90007000000', at: 13_000, slot: 5 });
    const { xs, candles, times } = draw();
    expect(xs).toHaveLength(3);
    expect(xs[2]! - xs[1]!).toBeCloseTo(2 * (xs[1]! - xs[0]!));
    expect(times[0]).not.toBe(times[1]);
    expect(candles.wickTops[1]).toBeLessThan(candles.bodyTops[1]!);
    expect(candles.bodyHeights[2]).toBe(1.5);
    expect(xs.every(x => x >= 0 && x <= width - 72)).toBe(true);
  });
});
