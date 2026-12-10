import { existingWriteOutcome, parseIdempotencyRecord } from '../../../workers/gateway/src/idempotency';

it('holds the lease until the in-flight write has had time to finish', () => {
  const record = { state: 'pending', bodyHash: 'intent', lease: 'original', leaseUntilMs: 120 } as const;
  expect(existingWriteOutcome(record, 'intent', 119)).toEqual({ status: 'in-flight' });
  expect(existingWriteOutcome(record, 'intent', 120)).toBeNull();
  expect(existingWriteOutcome(record, 'different', 120)).toEqual({ status: 'conflict' });
});

it('keeps uncertain and legacy transient outcomes bound to their original body', () => {
  const record = parseIdempotencyRecord(JSON.stringify({ state: 'done', bodyHash: 'intent',
    responseBody: JSON.stringify({ error: { code: -32005 } }), provider: 'helius', routing: 'broadcast' }));
  expect(record).toEqual({ state: 'uncertain', bodyHash: 'intent' });
  expect(existingWriteOutcome(record, 'different', 100)).toEqual({ status: 'conflict' });
  expect(existingWriteOutcome(record, 'intent', 100)).toBeNull();
});

it('replays a stored accepted signature without allowing the key to change intent', () => {
  const record = parseIdempotencyRecord(JSON.stringify({ state: 'done', bodyHash: 'intent',
    responseBody: JSON.stringify({ result: 'confirmed-acknowledgement' }), provider: 'helius', routing: 'broadcast' }));
  expect(existingWriteOutcome(record, 'different', 100)).toEqual({ status: 'conflict' });
  expect(existingWriteOutcome(record, 'intent', 100)).toEqual({ status: 'replay', record });
});
