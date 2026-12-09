import { parseFearGreedIndex } from '@/integrations/market-data/fearGreed';

const latest = { value: 40, value_classification: 'Neutral', update_time: '2026-08-08T00:00:00.000Z' };

it('reads the latest reading, its history and the next update', () => {
  const received = Date.parse('2026-08-08T13:00:00.000Z');
  expect(parseFearGreedIndex({
    data: latest,
    history: [
      latest,
      { value: 30, value_classification: 'Fear', update_time: '2026-08-07T00:00:00.000Z' },
      { value: 'bad', value_classification: 'Fear', update_time: '2026-08-06T00:00:00.000Z' },
      { value: 20, value_classification: 'Extreme Fear', update_time: '2026-08-09T00:00:00.000Z' },
    ],
    next_update_seconds: 600,
    source: 'Alternative.me',
  }, received)).toEqual({
    value: 40,
    classification: 'Neutral',
    source: 'Alternative.me',
    updatedAtMs: Date.parse(latest.update_time),
    history: [
      { value: 40, classification: 'Neutral', atMs: Date.parse(latest.update_time) },
      { value: 30, classification: 'Fear', atMs: Date.parse('2026-08-07T00:00:00.000Z') },
    ],
    nextUpdateAtMs: received + 600_000,
  });
});

it('accepts a gateway that sends no history or countdown', () => {
  const parsed = parseFearGreedIndex({ data: latest, source: 'Alternative.me' });
  expect(parsed.history).toEqual([]);
  expect(parsed.nextUpdateAtMs).toBeNull();
});

it('rejects an out-of-range latest reading', () => {
  expect(() => parseFearGreedIndex({
    data: { ...latest, value: 101 },
    source: 'Alternative.me',
  })).toThrow('invalid Fear and Greed data');
});
