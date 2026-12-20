/** @jest-environment node */
import { randomBytes, randomUUID } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import type { Transaction } from '@solana/web3.js';

import { actionTx } from '../../../src/integrations/perps-arena/instructions';
import { ArenaDeals, game, type Deal } from '../../../workers/gateway/src/arenaDeals';
import { ArenaDriver } from '../../../workers/gateway/src/arenaDriver';
import type { ArenaChain } from '../../../workers/gateway/src/arenaChain';
import type { Room } from '../../../workers/gateway/src/arenaBook';

const player = () => {
  const seed = randomBytes(32);
  return { seed, key: base58.encode(ed25519.getPublicKey(seed)), wallet: base58.encode(randomBytes(32)) };
};

function fixture() {
  const players = [player(), player()] as const;
  const id = randomUUID();
  const now = Date.now();
  const blockhash = base58.encode(randomBytes(32));
  const position = { side: null, equity: '1000000000', entries: 0, sequence: 0, entry: null, pending: null };
  const state: Deal = {
    id, revision: 0, amount: '1', pair: [...players], phase: 'playing', market: 'BTC', chartAt: now - 600,
    quote: null, signatures: [], funded: now - 32_000, blockhash, issue: null,
    inputs: [null, null], marks: [], retry: 0, failures: 0, until: 0, returned: false, replay: [false, false],
    payment: null, attempt: null, score: {
      start: now, players: [{ ...position }, { ...position }], prices: [], ended: 0, slot: 0, reason: 0, outcome: 0,
    },
  };
  const deals = Object.create(ArenaDeals.prototype) as ArenaDeals;
  deals.save = () => undefined;
  deals.read = () => state;
  const request = {
    id, action: 'move', sequence: 0, tick: 0, move: 'long', timing: 'start', order: { margin: '250000000', leverage: 5 },
  } as const;
  const play = (index: 0 | 1, at = now - 500) => {
    const { key, seed } = players[index];
    const tx = actionTx(id, key, blockhash, 0, 0, 'long', request.order, 'start');
    const proof = { blockhash, signature: base64.encode(ed25519.sign(tx.serializeMessage(), seed)) };
    return deals.change({ id } as Room, state, index, request, at, proof);
  };
  return { state, deals, now, play, players, blockhash };
}

describe('Arena input latency', () => {
  it('freezes setup at five seconds and binds a private pick to the saved margin, side and start', () => {
    const { state, deals, now, players, blockhash } = fixture();
    const { id } = state;
    const room = { id } as Room;
    const order = { margin: '123456789', leverage: 11 };
    const save = { action: 'setup', id, revision: 0, order } as const;
    const pick = { action: 'move', id, move: 'short', sequence: 0, tick: 0, timing: 'start', order } as const;
    const proof = (side: 'long' | 'short') => {
      const tx = actionTx(id, players[0].key, blockhash, 0, 0, side, order, 'start');
      return { blockhash, signature: base64.encode(ed25519.sign(tx.serializeMessage(), players[0].seed)) };
    };
    state.chartAt = now - 5_000;
    expect(deals.change(room, state, 0, save, now - 5_001)).toBeNull();
    expect(deals.change(room, state, 0, save, now - 5_001)).toBe('arena_setup_locked');
    expect(deals.change(room, state, 0, { ...save, revision: 1 }, now - 5_000)).toBe('arena_setup_locked');
    expect(deals.change(room, state, 0, pick, now - 5_001, proof('short'))).toBe('arena_side_missed');
    expect(deals.change(room, state, 0, pick, now - 5_000, proof('long'))).toBe('arena_move_rejected');
    const mismatch = { ...pick, order: { ...order, leverage: 10 } };
    expect(deals.change(room, state, 0, mismatch, now - 4_000, proof('short'))).toBe('arena_side_missed');
    expect(deals.change(room, state, 0, pick, now - 1, proof('short'))).toBe('arena_side_missed');
    state.chartAt = now - 1_000;
    expect(deals.change(room, state, 0, pick, now, proof('short'))).toBe('arena_side_missed');
    expect(deals.change(room, state, 0, pick, now - 900, proof('short'))).toBeNull();
    expect(game(state, 0)).toMatchObject({ atStart: true, pending: 'short', side: null, setup: { order } });
    expect(game(state, 1)).toMatchObject({ pending: null, sequence: 0 });
    expect(JSON.stringify(game(state, 1))).not.toContain(order.margin);
    expect(deals.change(room, state, 0, pick, now - 800, proof('short'))).toBe('arena_move_rejected');
  });

  it('sends the first available mark before reading the board when an opening is locked', async () => {
    const { state, deals, now } = fixture();
    state.score!.players[0] = { ...state.score!.players[0]!, pending: 'long', sequence: 1, atStart: true };
    state.marks = [{ at: now, price: '100000000', slot: 2 }];
    const calls: string[] = [];
    const chain = {
      tx: () => ({}),
      send: async () => { calls.push('tick'); },
      latest: async () => ({ blockhash: state.blockhash }),
      read: async () => { calls.push('read'); return { value: [null] }; },
    } as unknown as ArenaChain;
    await new ArenaDriver(deals, chain).run(state);
    expect(calls).toEqual(['tick', 'read']);
  });

  it('rejects late and duplicate picks even before the first price arrives', () => {
    const { play, state, now } = fixture();
    state.chartAt = now - 4_000;
    expect(play(0)).toBe('arena_side_missed');
    state.chartAt = now - 600;
    expect(play(0, now)).toBe('arena_side_missed');
    expect(play(0, now + 2_000)).toBe('arena_side_missed');
    expect(play(0)).toBeNull();
    expect(state.inputs[0]?.timing).toBe('start');
    expect(play(0)).toBe('arena_move_rejected');
    state.inputs[0] = null;
    state.score!.players[0]!.sequence = 1;
    expect(play(0)).toBe('arena_side_missed');
  });

  it('dispatches both verified packets before a board read and reconciles ambiguous delivery', async () => {
    const { play, state, deals, now } = fixture();
    state.score!.start = now + 3_000;
    expect(play(0, now)).toBeNull();
    expect(play(1, now)).toBeNull();
    const calls: string[] = [];
    const chain = {
      sign: (tx: Transaction) => tx,
      send: async () => { calls.push('send'); throw Error('Uncertain delivery'); },
      latest: async () => ({ blockhash: state.blockhash }),
      read: async () => { calls.push('read'); return { value: [null] }; },
    } as unknown as ArenaChain;
    await new ArenaDriver(deals, chain).run(state);
    expect(calls).toEqual(['send', 'send', 'read']);
    expect(state.inputs.every(Boolean)).toBe(true);
    expect(state.score?.players[0]?.side).toBeNull();
  });

  it('does not relay an expired order, a replay, or a move ahead of its observed deadline price', async () => {
    for (const condition of ['expired', 'replayed', 'observed']) {
      const { play, state, deals, now } = fixture();
      state.score!.start = now + 3_000;
      expect(play(0, now)).toBeNull();
      if (condition === 'expired') state.score!.start = now;
      if (condition === 'replayed') state.score!.players[0]!.sequence++;
      if (condition === 'observed') state.marks.push(null, { slot: 2, at: now + 1_000, price: '100000000' });
      const send = jest.fn();
      const chain = {
        send, sign: (tx: Transaction) => tx, latest: async () => ({ blockhash: state.blockhash }),
        read: async () => ({ value: [null] }),
      } as unknown as ArenaChain;
      await new ArenaDriver(deals, chain).run(state);
      expect(send).not.toHaveBeenCalled();
    }
  });
});
