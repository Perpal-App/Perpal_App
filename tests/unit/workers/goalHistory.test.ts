import { parseGoalHistory } from '../../../workers/gateway/src/goalHistoryHandler';

const hour = 3_600_000;
const now = Date.UTC(2026, 11, 5, 12);
const end = now - hour;
const start = end - 30 * 24 * hour;

describe('Goal Check history', () => {
  it('keeps the latest valid price and the closest sample thirty days earlier', () => {
    expect(parseGoalHistory({ prices: [
      [end, 110], [start - hour, 101], [start + hour / 2, 102.5], [end - hour, 109], [now + hour, 999],
    ] }, now)).toEqual({
      asset: 'SOL',
      source: 'CoinGecko',
      start: { atMs: start + hour / 2, priceUsd: '102.50000000' },
      end: { atMs: end, priceUsd: '110.00000000' },
      worstWeek: null,
      // One sample per six hours from the window's start, then the latest.
      series: [
        { atMs: start + hour / 2, priceUsd: '102.50000000' },
        { atMs: end - hour, priceUsd: '109.00000000' },
        { atMs: end, priceUsd: '110.00000000' },
      ],
    });
  });

  it('picks the largest percentage decline across exact seven-day UTC samples', () => {
    const midnight = Date.UTC(2026, 11, 5);
    const day = 24 * hour;
    const history = parseGoalHistory({ prices: [
      [midnight - 8 * day, 100], [midnight, 90], [start, 113], [midnight - 24 * day, 200],
      [midnight - day, 60], [midnight - 17 * day, 150], [end, 101], [midnight - hour, 1],
    ] }, now);
    expect(history.worstWeek).toEqual({
      start: { atMs: midnight - 8 * day, priceUsd: '100.00000000' },
      end: { atMs: midnight - day, priceUsd: '60.00000000' },
    });
  });

  it('rejects missing, stale, and nonpositive observations', () => {
    expect(() => parseGoalHistory({ prices: [[start - 3 * hour, 100], [end, 110]] }, now)).toThrow();
    expect(() => parseGoalHistory({ prices: [[start - 7 * hour, 100], [end - 7 * hour, 110]] }, now)).toThrow();
    expect(() => parseGoalHistory({ prices: [[start, 0], [end, 110]] }, now)).toThrow();
  });
});
