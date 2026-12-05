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
    });
  });

  it('rejects missing, stale, and nonpositive observations', () => {
    expect(() => parseGoalHistory({ prices: [[start - 3 * hour, 100], [end, 110]] }, now)).toThrow();
    expect(() => parseGoalHistory({ prices: [[start - 7 * hour, 100], [end - 7 * hour, 110]] }, now)).toThrow();
    expect(() => parseGoalHistory({ prices: [[start, 0], [end, 110]] }, now)).toThrow();
  });
});
