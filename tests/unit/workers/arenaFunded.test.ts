/** @jest-environment node */
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import { Keypair, Transaction } from '@solana/web3.js';
import { createWalletMultiAuthorityLegacySigner } from '../../../src/integrations/solana/walletTransactionAuthority';
import { stakeReview } from '../../../src/features/perps-arena/stakeReview';

import { parseArenaLobby, type ArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import { actionTx, fundingTx, profile } from '../../../src/integrations/perps-arena/instructions';
import { type Approval, type Quote } from '../../../src/integrations/perps-arena/funds';
import { ArenaBook } from '../../../workers/gateway/src/arenaBook';
import { ArenaDeals } from '../../../workers/gateway/src/arenaDeals';
import { ArenaDriver } from '../../../workers/gateway/src/arenaDriver';
import { ArenaPayout } from '../../../workers/gateway/src/arenaPayout';
import { ArenaChain, type BinaryAccount } from '../../../workers/gateway/src/arenaChain';

const pub = (seed: Uint8Array) => base58.encode(ed25519.getPublicKey(seed));
function actor() {
  const wallet = randomBytes(32);
  const key = randomBytes(32);
  return { owner: randomUUID(), wallet, key, person: { wallet: pub(wallet), key: pub(key) } };
}
const a = actor();
const b = actor();
const blockhash = base58.encode(randomBytes(32));
const enough = (): Awaited<ReturnType<ArenaChain['stakeBalances']>> => ({
  slot: 1, gaps: [{ missingUsdc: '0', missingLamports: '0' }, { missingUsdc: '0', missingLamports: '0' }],
});
const flat = { side: null, equity: '1000000000', entries: 0, sequence: 0, entry: null, pending: null };

describe('Funded devnet Arena', () => {
  let db: DatabaseSync;
  let book: ArenaBook;
  let deals: ArenaDeals;
  let chain: ArenaChain;
  let now: number;
  let id: string;
  let quote: Quote;

  function call(p: typeof a, request: ArenaRequest = { action: 'status' }, proof?: Approval, key = randomUUID()) {
    return book.execute({
      owner: p.owner, person: p.person, request, key, ...(proof ? { proof } : {}), bodyHash: JSON.stringify(request),
    }, now);
  }
  function seat(p: typeof a) {
    const lobby = parseArenaLobby(call(p));
    if (!lobby) throw Error('Invalid devnet state');
    return lobby.seat;
  }
  function paired(p: typeof a) {
    const s = seat(p);
    if (s?.phase !== 'paired') throw Error('Expected paired opponents');
    return s;
  }
  const sign = (p: typeof a, stake = '1.25', revision = 0): ArenaRequest => ({
    action: 'fund', id, revision,
    approval: { blockhash: quote.blockhash, signature: base64.encode(ed25519.sign(
      fundingTx(id, stake, quote).serializeMessage(), p.wallet,
    )) },
  });

  beforeEach(async () => {
    now = Date.now();
    db = new DatabaseSync(':memory:');
    const sql = {
      exec(query: string, ...args: (string | number)[]) {
        if (query.includes('CREATE TABLE')) return db.exec(query);
        const rows = db.prepare(query).all(...args);
        return { one: () => rows[0], toArray: () => rows };
      },
    } as unknown as SqlStorage;
    deals = new ArenaDeals(sql);
    book = new ArenaBook(sql, 'devnet', undefined, deals);
    call(a, { action: 'create', stake: '1.25' });
    const room = seat(a);
    if (room?.phase !== 'inviting') throw Error('Expected invite');
    id = room.id;
    expect(call({ ...a, owner: randomUUID() }, { action: 'join', code: room.code })).toEqual({
      error: 'arena_room_unavailable',
    });
    call(b, { action: 'join', code: room.code });
    chain = {
      latest: async () => ({ blockhash, lastValidBlockHeight: 100 }),
      stakeBalances: async () => enough(),
      rpc: async (_: boolean, method: string) => method === 'getGenesisHash' ? profile.genesis : { value: 10000 },
    } as unknown as ArenaChain;
    await new ArenaPayout(deals, chain).quote(deals.read(id)!);
    quote = seat(a)!.funding!.quote!;
  });
  afterEach(() => db.close());

  it.each([0, 1] as const)('fills only the reviewed wallet slot %i', async (slot) => {
    const player = slot === 0 ? a : b;
    const other = slot === 0 ? b : a;
    const one = Keypair.fromSeed(player.wallet);
    const two = Keypair.fromSeed(other.wallet);
    const tx = fundingTx(id, '1.25', quote);
    const original = tx.serializeMessage();
    let extra = false;
    const signer = createWalletMultiAuthorityLegacySigner({
      address: player.person.wallet, coSignerAddress: other.person.wallet, signingSlot: slot,
      provider: { request: async ({ params }) => {
        const signedTransaction = Transaction.from(params.transaction.serialize({ requireAllSignatures: false }));
        signedTransaction.partialSign(one);
        if (extra) signedTransaction.partialSign(two);
        return { signedTransaction };
      } },
    });
    const returned = await signer.signTransaction(tx);
    expect(returned.serializeMessage().equals(original)).toBe(true);
    expect(returned.signatures[slot]?.signature?.length).toBe(64);
    expect(returned.signatures[1 - slot]?.signature).toBeNull();
    extra = true;
    await expect(signer.signTransaction(tx)).rejects.toThrow();
  });

  it('verifies each signer, amount and revision before broadcasting exactly once', () => {
    const key = randomUUID();
    expect(seat(b)?.funding?.quote?.index).toBe(1);
    expect(call(b, sign(a))).toEqual({ error: 'arena_changed' });
    expect(call(a, sign(a, '1.26'))).toEqual({ error: 'arena_changed' });
    const approval = sign(a);
    const first = call(a, approval, undefined, key);
    expect(deals.read(id)?.phase).toBe('review');
    call(b, sign(b));
    expect(call(a, approval, undefined, key)).toEqual(first);
    expect(call(a, { action: 'leave', id })).toEqual({ error: 'arena_round_changed' });
    now += 900_000;
    book.prune(now);
    expect(seat(b)?.funding?.phase).toBe('broadcast');
    expect(deals.due(now)).toHaveLength(1);
  });

  it('invalidates partial signatures when room terms change', () => {
    call(a, sign(a));
    call(b, { action: 'counter', id, stake: '2', revision: 0 });
    expect(deals.read(id)?.signatures.every(s => !s)).toBe(true);
    expect(call(b, sign(b))).toEqual({ error: 'arena_changed' });
    expect(deals.read(id)?.revision).toBe(1);
  });

  it('refreshes the same match and requires fresh taps after one approval expires', async () => {
    const old = sign(b);
    call(a, sign(a));
    expect(stakeReview(paired(a), now).action).toBe('signed');
    now = quote.expires * 1000;
    expect(call(b, old)).toEqual({ error: 'arena_changed' });
    expect(stakeReview(paired(a), now).action).toBe('wait');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const driver = new ArenaDriver(deals, chain);
    try {
      const expired = deals.read(id)!;
      await driver.run(expired);
      await driver.run(expired);
      expect(deals.due(now)).toHaveLength(1);
      const fresh = base58.encode(randomBytes(32));
      chain.latest = async () => ({ blockhash: fresh, lastValidBlockHeight: 240 });
      await driver.run(deals.read(id)!);
      for (const p of [a,b]) {
        const s = paired(p);
        expect(s.id === id && s.stake === '1.25' && s.revision === 1).toBe(true);
        expect(s.agreed || s.opponentAgreed).toBe(false);
        expect(s.funding?.renewed).toBe(true);
        expect(stakeReview(s, now).action).toBe('sign');
      }
      expect(call(b, old)).toEqual({ error: 'arena_changed' });
      quote = paired(a).funding!.quote!;
      expect(quote.blockhash === fresh).toBe(true);
      call(b, sign(b, '1.25', 1));
      expect(paired(a).opponentAgreed).toBe(true);
      call(a, sign(a, '1.25', 1));
      expect(deals.read(id)?.phase).toBe('broadcast');
    } finally { clock.mockRestore(); }
  });

  it('keeps active opponents together and releases an idle seat after two minutes', () => {
    for (let i = 0; i < 10; i++) {
      now += 15_000;
      for (const p of [a,b]) call(p, { action: 'renew', id });
    }
    expect(paired(a).expiresAt).toBe(now + 120_000);
    now += 119_999;
    call(a, { action: 'renew', id });
    expect(paired(b).id === id).toBe(true);
    now += 1;
    book.prune(now);
    expect(seat(a) === null && seat(b) === null).toBe(true);
    expect(deals.read(id) === null).toBe(true);
  });

  it('retains the quick-match tier across a renewal and ignores retries for a superseded quote', async () => {
    call(a, { action: 'leave', id });
    call(a, { action: 'queue', stakes: ['1', '2'] });
    call(b, { action: 'queue', stakes: ['2'] });
    id = paired(a).id;
    const payout = new ArenaPayout(deals, chain);
    await payout.quote(deals.read(id)!);
    now = paired(b).funding!.quote!.expires * 1000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await payout.review(deals.read(id)!);
      await payout.quote(deals.read(id)!);
      call(b, { action: 'retry', id });
      for (const p of [a,b]) {
        const s = paired(p);
        expect(s.mode === 'quick' && s.id === id && s.stake === '2' && s.revision === 1).toBe(true);
        expect(stakeReview(s, now).action).toBe('sign');
      }
    } finally { clock.mockRestore(); }
  });

  it('hides stale readiness during an RPC failure and recovers without losing the pair', async () => {
    const driver = new ArenaDriver(deals, chain);
    chain.stakeBalances = async () => { throw Error('Unavailable'); };
    await driver.run(deals.read(id)!);
    expect(stakeReview(paired(b), now).action).toBe('wait');
    expect(call(a, sign(a))).toEqual({ error: 'arena_balances' });
    chain.stakeBalances = async () => enough();
    await driver.run(deals.read(id)!);
    expect(stakeReview(paired(a), now).action).toBe('sign');
    expect(paired(b).id === id).toBe(true);
  });

  it('rechecks both balances, withholds private deficits and enables one-tap signing after top-up', async () => {
    const payout = new ArenaPayout(deals, chain);
    const gap = enough();
    gap.gaps[0] = { missingUsdc: '1', missingLamports: '1' };
    chain.stakeBalances = async () => gap;
    await payout.review(deals.read(id)!);
    expect(stakeReview(paired(a), now)).toMatchObject({
      action: 'check', shortfall: '+0.000001USDC +0.000000001SOL',
    });
    expect(paired(b).funding?.readiness).toEqual({ ...enough().gaps[1], opponentReady: false });
    expect(stakeReview(paired(b), now).shortfall).toBe('Opponent needs funds');
    expect(call(b, sign(b))).toEqual({ error: 'arena_balances' });
    expect(deals.read(id)!.retry).toBeLessThanOrEqual(Date.now() + 5_000);
    call(a, { action: 'retry', id });
    chain.stakeBalances = async () => enough();
    await new ArenaDriver(deals, chain).run(deals.due(now)[0]!);
    expect(stakeReview(paired(a), now).action).toBe('sign');
    expect(stakeReview(paired(b), now).action).toBe('sign');
    expect(paired(a).revision).toBe(0);
    call(b, { action: 'leave', id });
    expect(seat(a) === null).toBe(true);
  });

  it('checks the canonical token accounts and exact per-player SOL reserve at a fresh slot', async () => {
    const data = Buffer.alloc(165);
    data.set(base58.decode(profile.usdc));
    data.set(base58.decode(a.person.wallet), 32);
    data.writeBigUInt64LE(1_000_000n, 64);
    const token: BinaryAccount = {
      data: [data.toString('base64'), 'base64'], owner: profile.protocol.token, lamports: 0,
    };
    const reader = Object.create(ArenaChain.prototype) as ArenaChain;
    reader.read = async (_, keys) => {
      expect(keys.length).toBe(4);
      return {
        context: { slot: 42 },
        value: [{ ...token, lamports: 14_999_999 }, token, null, null],
      };
    };
    expect((await reader.stakeBalances(quote.pair, '1.25', 42)).gaps).toEqual([
      { missingUsdc: '250000', missingLamports: '1' },
      { missingUsdc: '1250000', missingLamports: '7500000' },
    ]);
    await expect(reader.stakeBalances(quote.pair, '1.25', 43)).rejects.toThrow();
    data.set(base58.decode(b.person.wallet), 32);
    token.data[0] = data.toString('base64');
    await expect(reader.stakeBalances(quote.pair, '1.25')).rejects.toThrow();
  });

  it('never replaces a joint submission until finalized expiry and proven absence of escrow', async () => {
    call(a, sign(a));
    const checking = new ArenaPayout(deals, chain).review(deals.read(id)!);
    call(b, sign(b));
    await checking;
    expect(deals.read(id)?.balances).toBeUndefined();
    const payout = new ArenaPayout(deals, chain);
    let height = quote.height;
    let slot = 499;
    let landed = false;
    chain.rpc = jest.fn().mockImplementation(async () => ({ blockHeight: height, absoluteSlot: 500 }));
    chain.read = async (_, __, min, commitment) => {
      if (min) {
        expect(min).toBe(500);
        expect(commitment).toBe('finalized');
      }
      return { context: { slot }, value: [min && landed ? {} as BinaryAccount : null] };
    };
    now = quote.expires * 1_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await payout.broadcast(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('broadcast');
      height += 1;
      await payout.broadcast(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('broadcast');
      slot = 500;
      landed = true;
      await payout.broadcast(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('broadcast');
      landed = false;
      await payout.broadcast(deals.read(id)!);
      expect(paired(a).funding?.phase).toBe('preparing');
      expect(paired(b).expiresAt).toBe(now + 120_000);
    } finally { clock.mockRestore(); }
  });

  function playing() {
    call(a, sign(a));
    call(b, sign(b));
    deals.update(id, 0, d => {
      d.phase = 'playing';
      d.blockhash = blockhash;
      d.score = {
        prices: ['100000000'], start: now, ended: 0, outcome: 0, reason: 0, slot: 10,
        players: [flat, flat],
      };
    });
  }

  it('advances on the next fresh Phoenix second without inventing prices for a gap', () => {
    playing();
    const mark = { price: '100000100', slot: 12, at: now + 3_000 };
    deals.observe(mark, mark.at);
    deals.observe({ ...mark, at: now + 4_000 }, now + 4_000);
    deals.observe({ ...mark, at: now + 1_000, slot: 13 }, now + 4_000);
    expect(deals.read(id)?.marks).toEqual([null, null, null, mark]);
    deals.update(id, 0, d => {
      d.score!.prices.push('0', '0', mark.price);
      d.score!.slot = mark.slot;
    });
    now += 3_000;
    for (const p of [a, b]) {
      expect(seat(p)).toMatchObject({ game: { prices: ['100000000', mark.price], ticks: [0, 3] } });
    }
  });

  it('keeps the BTC feed fresh without drawing setup history or revealing orders', () => {
    playing();
    deals.update(id, 0, d => {
      d.score!.start = now + 15_000;
      d.score!.prices = [];
      d.score!.players[1]!.equity = '999226429';
    });
    deals.observe({ slot: 11, price: '55000000', at: now }, now, 'SOL');
    deals.observe({ slot: 12, price: '90345000000', at: now }, now);
    expect(deals.read(id)?.marks).toEqual([]);
    expect(deals.read(id)?.chartAt).toBe(now);
    expect(seat(a)).toMatchObject({ game: { market: 'BTC', prices: [], opponentPnl: '-773571' } });
    expect(seat(b)).toMatchObject({ game: { opponentPnl: '0', prices: [] } });
    for (const p of [a, b]) expect(seat(p)).not.toHaveProperty('game.candles');
    const start = Math.ceil((now + 15_000) / 1000) * 1000;
    deals.update(id, 0, d => { d.score!.start = start; });
    const opened: string[] = [];
    deals.observe({ slot: 13, price: '90000000000', at: start }, start, 'BTC', opened);
    deals.observe({ slot: 14, price: '90100000000', at: start + 50 }, start + 50, 'BTC', opened);
    expect(opened).toEqual([id]);
    for (const p of [a, b]) expect(seat(p)).toMatchObject({ game: {
      prices: [], candles: [{ timeMs: start, close: '90000000000' }],
    } });
  });

  it('shares candle extrema without changing the price used by PER', () => {
    playing();
    const price = '100000000';
    deals.update(id, 0, d => { d.marks = [{ slot: 10, price, at: now }]; });
    deals.observe({ slot: 11, price: '100100000', at: now + 500 }, now + 500);
    deals.observe({ slot: 12, price: '99900000', at: now + 800 }, now + 800);
    deals.observe({ slot: 13, price, at: now + 1_000 }, now + 1_000);
    deals.update(id, 0, d => { d.score!.prices.push(price); });
    expect(deals.read(id)?.marks[0]?.price).toBe(price);
    for (const p of [a, b]) {
      expect(seat(p)).toMatchObject({ game: {
        prices: [price, price], ranges: [{ low: price, high: price }, { low: '99900000', high: '100100000' }],
      } });
    }
  });

  it('binds the opening pick to the player, saved setup and side, with no second attempt', () => {
    playing();
    deals.update(id, 0, d => {
      d.score!.start = now + 4_000;
      d.score!.prices = [];
      d.chartAt = now;
    });
    const order = { margin: '250000000', leverage: 5 };
    const move = { action: 'move', move: 'long', tick: 0, sequence: 0, timing: 'start', id, order } as const;
    const signPick = (side: 'long' | 'short', terms = order) => {
      const tx = actionTx(id, a.person.key, blockhash, 0, 0, side, terms, 'start');
      return { blockhash, signature: base64.encode(ed25519.sign(tx.serializeMessage(), a.key)) };
    };
    const proof = signPick('long');
    const flip = { ...move, move: 'short' } as const;
    const rejected = { error: 'arena_move_rejected' };
    for (const terms of [{ ...order, leverage: 8 }, { ...order, margin: '10000' }, { ...order, margin: '1000000001' }]) {
      expect(call(a, { ...move, order: terms }, signPick('long', terms))).toEqual({ error: 'arena_side_missed' });
      expect(call(a, move, signPick('long', terms))).toEqual(rejected);
    }
    expect(call(b, move, proof)).toEqual(rejected);
    expect(call(a, flip, proof)).toEqual(rejected);
    call(a, move, proof);
    expect(call(a, move, proof)).toEqual(rejected);
    expect(call(a, flip, signPick('short'))).toEqual(rejected);
    expect(call(a, { action: 'forfeit', id }, proof)).toEqual(rejected);
    expect(deals.read(id)?.inputs[0]).toMatchObject({ move: 'long', order });
    expect(seat(b)).toMatchObject({ game: { pending: null, sequence: 0 } });
    expect(JSON.stringify(seat(b))).not.toContain(proof.signature);
  });

  it('cannot sign a manual trade or reopen once the match has started', () => {
    playing();
    const order = { margin: '250000000', leverage: 5 };
    expect(() => actionTx(id, a.person.key, blockhash, 0, 0, 'long', order)).toThrow();
    expect(() => actionTx(id, a.person.key, blockhash, 0, 1, 'long', order, 'start')).toThrow();
    const tx = actionTx(id, a.person.key, blockhash, 0, 0, 'long', order, 'start');
    const proof = { blockhash, signature: base64.encode(ed25519.sign(tx.serializeMessage(), a.key)) };
    const pick = { action: 'move', move: 'long', tick: 0, sequence: 0, timing: 'start', id, order } as const;
    expect(call(a, pick, proof)).toEqual({ error: 'arena_side_missed' });
    expect(deals.read(id)?.inputs[0]).toBeNull();
  });

  it('automatically starts settlement when the 15 second result window closes', async () => {
    playing();
    deals.update(id, 0, d => {
      d.phase = 'result';
      d.score = { ...d.score!, outcome: 1, reason: 2, ended: now };
      d.until = now + 15_000;
      d.returned = true;
    });
    const driver = new ArenaDriver(deals, {} as ArenaChain);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 14_999);
    try {
      await driver.run(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('result');
      now += 15_000;
      clock.mockReturnValue(now);
      expect(call(b, { action: 'rematch', id })).toEqual({ error: 'arena_round_changed' });
      await driver.run(deals.due(now)[0]!);
      expect(deals.read(id)?.phase).toBe('settling');
    } finally { clock.mockRestore(); }
  });

  it('waits for a proof through an outage before requesting a timeout refund', async () => {
    playing();
    deals.update(id, 0, d => { d.funded = now; });
    const driver = new ArenaDriver(deals, {
      read: async (er: boolean) => {
        if (er) throw Error('Rollup unavailable');
        return { value: [{ owner: profile.protocol.delegation }] };
      },
      latest: async () => { throw Error('Rollup unavailable'); },
    } as unknown as ArenaChain);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 179_999);
    try {
      await driver.run(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('playing');
      clock.mockReturnValue(now + 180_000);
      await driver.run(deals.read(id)!);
      expect(deals.read(id)?.phase).toBe('settling');
      expect(deals.read(id)?.score?.outcome).toBe(4);
      expect(seat(b)?.funding?.payout).toBeNull();
      expect(call(a, { action: 'dismiss', id })).toEqual({ error: 'arena_round_changed' });
    } finally { clock.mockRestore(); }
  });

  it('keeps both results pending until both balances refresh and never rolls the pot over', async () => {
    playing();
    deals.update(id, 0, d => {
      d.score = { ...d.score!, outcome: 2, reason: 2, ended: now };
      d.phase = 'result';
      d.until = now + 15_000;
    });
    call(a, { action: 'rematch', id });
    call(b, { action: 'rematch', id });
    expect(call(a, { action: 'dismiss', id })).toEqual({ error: 'arena_round_changed' });
    deals.update(id, 0, d => {
      d.phase = 'refresh';
      d.payment = { amounts: ['0', '2500000'], costs: ['7500','7500'], slot: 46, balances: [null,null] };
    });
    const wallet = jest.fn().mockRejectedValueOnce(Error('Behind')).mockResolvedValue({ usdc: '20', lamports: '10' });
    const relay = new ArenaPayout(deals, { wallet } as unknown as ArenaChain);
    await expect(relay.refresh(deals.read(id)!)).rejects.toThrow('Behind');
    expect(seat(a)?.funding?.phase).toBe('refresh');
    await relay.refresh(deals.read(id)!);
    expect(wallet).toHaveBeenCalledWith(b.person, 46);
    expect(seat(b)?.funding?.payout).toBe('2500000');
    call(b, { action: 'rematch', id });
    expect(seat(a)?.funding?.phase).toBe('paid');
    call(a, { action: 'rematch', id });
    expect(seat(b)?.id).not.toBe(id);
    expect(seat(a)?.funding?.phase).toBe('preparing');
    expect(deals.read(id)).toBeNull();
  });
});
