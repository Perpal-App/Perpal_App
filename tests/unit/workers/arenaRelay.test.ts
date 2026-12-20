/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { base58, base64 } from '@scure/base';
import { Keypair, type TransactionInstruction } from '@solana/web3.js';

import { profile, tag } from '../../../src/integrations/perps-arena/instructions';
import type { ArenaRequest } from '../../../src/integrations/perps-arena/protocol';
import { ArenaBook, type ArenaCall } from '../../../workers/gateway/src/arenaBook';
import type { ArenaChain, BinaryAccount } from '../../../workers/gateway/src/arenaChain';
import { ArenaDeals } from '../../../workers/gateway/src/arenaDeals';
import { decodeLobby, lobbyPda } from '../../../workers/gateway/src/arenaLobbyPda';
import { ArenaMatchRelay } from '../../../workers/gateway/src/arenaMatchRelay';

const key = () => Keypair.generate().publicKey.toBase58();
const player = () => ({ owner: randomUUID(), person: { wallet: key(), key: key() } });
const call = (a: ReturnType<typeof player>, request: ArenaRequest): ArenaCall =>
  ({ ...a, request, key: randomUUID(), bodyHash: JSON.stringify(request) });

function fixture() {
  const db = new DatabaseSync(':memory:');
  const storage = {
    sql: {
      exec(query: string, ...args: (string | number | null)[]) {
        if (query.includes('CREATE TABLE')) return db.exec(query);
        const rows = db.prepare(query).all(...args);
        return { one: () => rows[0], toArray: () => rows };
      },
    },
    transactionSync: (fn: () => unknown) => fn(), getAlarm: async () => null, setAlarm: async () => undefined,
  } as unknown as DurableObjectStorage;
  const deals = new ArenaDeals(storage.sql);
  const book = new ArenaBook(storage.sql, 'devnet', undefined, deals, true);
  const bytes = Buffer.alloc(6790);
  tag('account:Lobby').copy(bytes);
  bytes.set(base58.decode(profile.recorder), 8);
  bytes[40] = 1;
  const account = (): BinaryAccount => ({ owner: profile.program, data: [base64.encode(bytes), 'base64'], lamports: 1 });
  const wire = { offline: false, drop: false, reject: 0, writes: 0 };
  const chain = {
    read: async () => {
      if (wire.offline) throw Error('Network unavailable');
      return { value: [account()] };
    },
    latest: async () => ({ blockhash: key() }),
    tx: (ix: TransactionInstruction) => ix,
    send: async (er: boolean, ix: TransactionInstruction) => {
      expect(er).toBe(true);
      expect(ix.keys[1]!.pubkey.equals(lobbyPda)).toBe(true);
      const b = ix.data;
      expect(b.length).toBe(178);
      expect(b.subarray(0,8).equals(tag('global:matchmake'))).toBe(true);
      const revision = b.readBigUInt64LE(8);
      expect(revision).toBe(bytes.readBigUInt64LE(41));
      wire.writes++;
      bytes.writeBigUInt64LE(revision + 1n, 41);
      b.copy(bytes, 49, 16, 48);
      bytes[81] = wire.reject;
      const r = bytes.subarray(102);
      const expires = BigInt(Math.floor(Date.now()/1000) + 120);
      const op = b[56];
      if (!wire.reject) {
        if (op === 4) {
          bytes.writeUInt32LE(0,98);
        } else if (op === 5) {
          expect(b.readBigUInt64LE(170)).toBe(r.readBigUInt64LE(185));
          b.copy(r, 185, 162, 170);
        } else if (op === 2 || (op === 0 && bytes.readUInt32LE(98))) {
          b.copy(r, 96, 57, 137);
          r[184] = 0;
          if (op === 0) r.writeBigUInt64LE(2_000_000n, 185);
          r.writeBigInt64LE(expires, 201);
        } else {
          bytes.writeUInt32LE(1,98);
          b.copy(r, 0, 137, 153);
          b.copy(r, 16, 57, 137);
          b.copy(r, 176, 153, 170);
        }
        r.writeBigInt64LE(expires, 193);
        r.copy(bytes, 82, 0, 16);
      }
      if (wire.drop) { wire.offline = true; throw Error('Lost reply'); }
    },
  } as unknown as ArenaChain;
  const open = () => new ArenaMatchRelay(storage, book, deals, chain);
  return { db, bytes, account, wire, deals, book, open, relay: open() };
}

describe('PER matchmaking relay', () => {
  it('projects the chosen on-chain tier and rejects duplicate request keys with changed terms', async () => {
    const f = fixture();
    try {
      const a = player();
      const b = player();
      const first = call(a, { action: 'queue', stakes: ['1','2'] });
      const second = call(b, { action: 'queue', stakes: ['2','5'] });
      const [waiting, paired] = await Promise.all([f.relay.execute(first), f.relay.execute(second)]);
      expect(waiting).toMatchObject({ seat: { phase: 'searching', stakes: ['1','2'] } });
      const id = f.book.room(a.owner, Date.now())!.id;
      expect(paired).toMatchObject({ seat: { phase: 'paired', id, stake: '2' } });
      expect(f.deals.read(id)?.privateRoom).toBe(true);
      expect(await f.relay.execute(second)).toEqual(paired);
      expect(await f.relay.execute({ ...second, bodyHash: 'other' })).toEqual({ error: 'idempotency_conflict' });
      expect(f.wire.writes).toBe(2);
      f.bytes.writeBigUInt64LE(1_000_000n, 102+185);
      expect(await f.relay.execute(call(b, { action: 'fund', id, revision: 0,
        approval: { blockhash: 'fake', signature: 'fake' } }))).toEqual({ error: 'arena_expired' });
      expect(f.deals.read(id)?.signatures).toEqual([null, null]);
    } finally { f.db.close(); }
  });

  it('recovers an accepted invite after a lost reply without submitting twice', async () => {
    const f = fixture();
    try {
      const a = player();
      const b = player();
      const create = call(a, { action: 'create', stake: '1.25' });
      f.wire.drop = true;
      await expect(f.relay.execute(create)).rejects.toThrow();
      expect(f.book.room(a.owner, Date.now())).toBeUndefined();
      expect(f.relay.execute(call(a, { action: 'status' }))).toMatchObject({ seat: null });
      f.wire.drop = f.wire.offline = false;
      const restarted = f.open();
      await restarted.recover();
      const room = f.book.room(a.owner, Date.now())!;
      expect(await restarted.execute(create)).toMatchObject({ seat: { phase: 'inviting', code: room.code } });
      expect(f.wire.writes).toBe(1);
      const id = room.id;
      await restarted.execute(call(b, { action: 'join', code: room.code! }));
      expect(await restarted.execute(call(a, { action: 'counter', revision: 0, id, stake: '2.3456' })))
        .toMatchObject({ seat: { phase: 'paired', stake: '2.3456', revision: 1 } });
      expect(await restarted.execute(call(b, { action: 'leave', id }))).toMatchObject({ seat: null });
      expect(f.book.room(a.owner, Date.now())).toBeUndefined();
    } finally { f.db.close(); }
  });

  it('fails closed on an unsealed, corrupt or unavailable lobby and respects on-chain rejections', async () => {
    const f = fixture();
    try {
      const request = call(player(), { action: 'queue', stakes: ['1'] });
      expect(() => decodeLobby({ ...f.account(), owner: key() })).toThrow();
      f.bytes[40] = 0;
      await expect(f.relay.execute(request)).rejects.toThrow();
      f.bytes[40] = 1;
      f.bytes.writeUInt32LE(33,98);
      expect(() => decodeLobby(f.account())).toThrow();
      f.bytes.writeUInt32LE(0,98);
      f.wire.reject = 1;
      expect(await f.relay.execute(request)).toEqual({ error: 'arena_busy' });
      expect(f.book.room(request.owner, Date.now())).toBeUndefined();
    } finally { f.db.close(); }
  });
});
