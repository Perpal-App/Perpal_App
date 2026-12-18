/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import {
  arenaPot, arenaStake, parseArenaLobby, parseArenaRequest, type ArenaRequest,
} from '../../../src/integrations/perps-arena/protocol';
import { ArenaBook } from '../../../workers/gateway/src/arenaBook';
import { handlePerpsArena } from '../../../workers/gateway/src/perpsArenaHandler';

describe('Perps Arena lobby', () => {
  let db: DatabaseSync;
  let book: ArenaBook;
  let now: number;
  beforeEach(() => {
    now = 1_000_000;
    db = new DatabaseSync(':memory:');
    const sql = {
      exec(query: string, ...args: (string | number)[]) {
        if (query.includes('CREATE TABLE')) return db.exec(query);
        const rows = db.prepare(query).all(...args);
        return { one: () => rows[0], toArray: () => rows };
      },
    };
    book = new ArenaBook(sql as unknown as SqlStorage, 'devnet');
  });
  afterEach(() => db.close());

  function call(owner: string, request: ArenaRequest = { action: 'status' }, key = randomUUID()) {
    return book.execute({ owner, request, key, bodyHash: JSON.stringify(request) }, now);
  }

  function seat(owner: string) {
    const view = parseArenaLobby(call(owner));
    if (!view) throw new Error('Invalid lobby response.');
    return view.seat;
  }

  it('only accepts valid USDC precision and a pot that fits into an SPL amount', () => {
    expect(arenaStake('1.250000')).toBe('1.25');
    expect(arenaPot('1.000001')).toBe('2.000002');
    for (const stake of ['0.99', '1e6', '1.0000001', '-1', '9223372036854.775808', 1]) {
      expect(parseArenaRequest({ action: 'create', stake })).toBeNull();
    }
    expect(parseArenaRequest({ action: 'queue', stakes: ['2', '2'] })).toBeNull();
    expect(parseArenaRequest({ action: 'queue', stakes: ['2.5'] })).toBeNull();
    expect(parseArenaRequest({ action: 'join', code: 'bad' })).toBeNull();
    expect(parseArenaRequest({ action: 'status', owner: 'other' })).toBeNull();
    expect(parseArenaLobby({ now, waiting: {}, seat: null })).toBeNull();
  });

  it('recovers the same round, protects it from stale leave, and rotates its ID on mutual rematch', () => {
    call('a', { action: 'queue', stakes: ['1'] });
    call('b', { action: 'queue', stakes: ['1'] });
    const id = seat('a')!.id;
    call('a', { action: 'ready', revision: 0, id });
    expect(seat('b')).toMatchObject({ phase: 'paired', opponentAgreed: true });
    call('b', { action: 'ready', revision: 0, id });
    expect(call('a', { action: 'leave', id })).toEqual({ error: 'arena_round_changed' });
    book.tick(now, { at: now, price: '100000000', slot: 42 });
    now += 25_000;
    book.tick(now, { at: now, price: '100000000', slot: 43 });
    const key = randomUUID();
    const move = {
      action: 'move', tick: 0, sequence: 0, move: 'long', id, timing: 'start',
      order: { margin: '250000000', leverage: 5 },
    } as const;
    expect(call('a', move, key)).toEqual(call('a', move, key));
    expect(seat('b')).toMatchObject({ id, phase: 'game', game: { pending: null, side: null } });
    expect(seat('a')).toMatchObject({ id, phase: 'game', game: { pending: 'long', sequence: 1 } });
    now += 5_000;
    book.tick(now, { at: now, price: '100000000', slot: 44 });
    expect(seat('a')).toMatchObject({ game: { side: 'long', entries: 1, sequence: 1 } });
    call('b', { action: 'forfeit', id });
    expect(seat('a')).toMatchObject({ game: { result: { outcome: 'win' } } });
    call('a', { action: 'rematch', id });
    call('b', { action: 'rematch', id });
    expect(seat('a')!.id).not.toBe(id);
    expect(seat('b')).toMatchObject({ id: seat('a')!.id, game: { equity: '1000000000', result: null } });
    expect(call('a', move)).toEqual({ error: 'arena_expired' });
  });

  it('retains a disconnected player’s result after their opponent finishes', () => {
    call('a', { action: 'queue', stakes: ['2'] });
    call('b', { action: 'queue', stakes: ['2'] });
    const id = seat('a')!.id;
    for (const actor of ['a', 'b']) call(actor, { action: 'ready', id, revision: 0 });
    call('a', { action: 'forfeit', id });
    call('a', { action: 'finish', id });
    expect(seat('a')).toBeNull();
    now += 16_000;
    expect(seat('b')).toMatchObject({ phase: 'game', game: { result: { outcome: 'win' } } });
    expect(call('b', { action: 'rematch', id })).toEqual({ error: 'arena_round_changed' });
    call('b', { action: 'finish', id });
    expect(seat('b')).toBeNull();
  });

  it('matches the oldest compatible player once and hides all their other seats', () => {
    call('first', { action: 'queue', stakes: ['2', '5'] });
    call('second', { action: 'queue', stakes: ['1'] });
    expect(call('first')).toMatchObject({ waiting: { '1': 1, '2': 0, '5': 0 } });
    expect(call('first', { action: 'create', stake: '1' })).toEqual({ error: 'arena_busy' });
    const paired = call('third', { action: 'queue', stakes: ['1', '5'] });
    expect(paired).toMatchObject({ seat: { phase: 'paired', stake: '5' }, waiting: { '1': 1, '2': 0, '5': 0 } });
    expect(seat('first')?.id).toBe(seat('third')?.id);
    expect(seat('second')?.phase).toBe('searching');
    expect(JSON.stringify(paired)).not.toContain('first');
  });

  it('resumes an active search, expires stale presence and rejects late cancellation of a new search', () => {
    call('a', { action: 'queue', stakes: ['1'] });
    const id = seat('a')!.id;
    now += 15_000;
    call('a', { action: 'renew', id });
    now += 10_000;
    expect(seat('a')?.id).toBe(id);
    now += 11_000;
    expect(call('b')).toMatchObject({ waiting: { '1': 0 } });
    expect(seat('a')).toBeNull();
    call('a', { action: 'queue', stakes: ['1'] });
    expect(call('a', { action: 'leave', id })).toEqual({ error: 'arena_expired' });
    expect(seat('a')?.id).not.toBe(id);
  });

  it('deduplicates room creation, resets agreement on counter and rejects stale terms', () => {
    const key = randomUUID();
    const req = { action: 'create', stake: '2.5' } as const;
    const created = call('host', req, key);
    const room = seat('host');
    if (room?.phase !== 'inviting') throw new Error('Missing invite');
    const { id, code } = room;
    call('guest', { action: 'join', code });
    expect(call('host', req, key)).toEqual(created);
    expect(call('host', { ...req, stake: '3' }, key)).toEqual({ error: 'idempotency_conflict' });
    expect(call('other', { action: 'join', code })).toEqual({ error: 'arena_room_unavailable' });
    call('guest', { action: 'ready', id, revision: 0 });
    expect(seat('host')).toMatchObject({ opponentAgreed: true, agreed: false });
    call('host', { action: 'counter', id, revision: 0, stake: '4.25' });
    expect(seat('guest')).toMatchObject({ revision: 1, stake: '4.25', agreed: false, opponentAgreed: false });
    expect(call('guest', { action: 'ready', id, revision: 0 })).toEqual({ error: 'arena_changed' });
    call('guest', { action: 'leave', id });
    expect(seat('host')).toBeNull();
    expect(seat('guest')).toBeNull();
  });

  it('retires expired invite codes and old replay records', () => {
    call('a', { action: 'create', stake: '1' });
    const room = seat('a');
    if (room?.phase !== 'inviting') throw new Error('Missing invite');
    now += 300_000;
    expect(call('b', { action: 'join', code: room.code })).toEqual({ error: 'arena_room_unavailable' });
    expect(book.prune(now + 601_000)).toBeNull();
  });
});

describe('Arena gateway', () => {
  const abort = new AbortController();
  const input = {
    signal: abort.signal, owner: 'device', bodyHash: 'digest', traceId: 'trace',
    key: null, env: {}, payload: { action: 'status' },
  };
  it('rejects malformed, unkeyed and cancelled requests and fails closed without the binding', async () => {
    expect((await handlePerpsArena({ ...input, payload: {} })).response.status).toBe(400);
    expect((await handlePerpsArena({ ...input, payload: { action: 'create', stake: '1' } })).response.status).toBe(400);
    expect((await handlePerpsArena(input)).response.status).toBe(503);
    const cancelled = new AbortController();
    cancelled.abort();
    expect((await handlePerpsArena({ ...input, signal: cancelled.signal })).response.status).toBe(499);
  });
});
