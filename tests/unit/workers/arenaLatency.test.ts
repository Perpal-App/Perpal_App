/** @jest-environment node */
import { randomBytes, randomUUID } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import type { Transaction } from '@solana/web3.js';

import { actionTx } from '../../../src/integrations/perps-arena/instructions';
import { ArenaDeals, type Deal } from '../../../workers/gateway/src/arenaDeals';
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
    id, action: 'move', sequence: 0, tick: 1, move: 'long', timing: 'next', order: { margin: '50000000', leverage: 7 },
  } as const;
  const play = (index: 0 | 1, at = now, legacySignature = false) => {
    const { key, seed } = players[index];
    const tx = actionTx(id, key, blockhash, 1, 0, 'long', request.order, legacySignature ? undefined : 'next');
    const proof = { blockhash, signature: base64.encode(ed25519.sign(tx.serializeMessage(), seed)) };
    return deals.change({ id } as Room, state, index, request, at, proof);
  };
  return { state, deals, now, play };
}

describe('Arena input latency', () => {
  it('accepts a signed opening before the first score only on a fresh feed, once, at the start', () => {
    const { play, state, now } = fixture();
    expect(play(0, now - 1)).toBe('arena_move_rejected');
    expect(play(0, now, true)).toBe('arena_move_rejected');
    state.chartAt = now - 3_001;
    expect(play(0)).toBe('arena_move_rejected');
    state.chartAt = now;
    expect(play(0, now + 2_000)).toBe('arena_move_rejected');
    expect(play(0)).toBeNull();
    expect(state.inputs[0]?.timing).toBe('next');
    expect(play(0)).toBe('arena_move_rejected');
  });

  it('dispatches both verified packets before a board read and reconciles ambiguous delivery', async () => {
    const { play, state, deals } = fixture();
    expect(play(0)).toBeNull();
    expect(play(1)).toBeNull();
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
      expect(play(0)).toBeNull();
      if (condition === 'expired') state.score!.start = now - 2_000;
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
