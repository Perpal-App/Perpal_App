import { sha256 } from '@noble/hashes/sha2.js';
import { base58, base64 } from '@scure/base';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { decimal, stakeUnits, type Participant } from '../../../src/integrations/perps-arena/funds';
import { profile, tag } from '../../../src/integrations/perps-arena/instructions';
import { ARENA_TIERS, arenaStake, validArenaCode } from '../../../src/integrations/perps-arena/protocol';
import { inviteCode, type ArenaCall, type Rejection } from './arenaBook';
import type { BinaryAccount } from './arenaChain';

const programId = new PublicKey(profile.program);
const recorder = new PublicKey(profile.recorder);
export const [lobbyPda] = PublicKey.findProgramAddressSync(
  [Buffer.from('arena-lobby-v1'), recorder.toBytes()], programId,
);
const [permission] = PublicKey.findProgramAddressSync(
  [Buffer.from('permission:'), lobbyPda.toBytes()], new PublicKey(profile.protocol.permission),
);
const errors: (Rejection | null)[] = [
  null, 'arena_busy', 'arena_expired', 'arena_room_unavailable', 'arena_changed', 'arena_recording_busy',
];
const digest = (s: string) => Buffer.from(sha256(Buffer.from(s)));
const actor = (owner: string) => digest(owner).subarray(0, 16);
const uuid = (data: Buffer) => data.subarray(0,16).toString('hex')
  .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const number = (value: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(value);
  return b;
};
type Member = Participant & { actor: string };
export function matches(p: Member | null, owner: string, identity: Participant | null | undefined) {
  return !!p && !!identity && p.actor === actor(owner).toString('hex') &&
    p.wallet === identity.wallet && p.key === identity.key;
}

export type Pending = {
  call: ArenaCall; revision: string; digest: string; deadline: number;
  id: string; op: number; code: string; previous: string | null;
};

export const commandDigest = (call: ArenaCall) =>
  digest(JSON.stringify([call.owner, call.key, call.bodyHash])).toString('hex');

export function command(call: ArenaCall, revision: bigint, previous: string | null, now: number): Pending {
  const req = call.request;
  const op = ['queue','create','join','renew','leave','counter','rematch','dismiss'].indexOf(req.action);
  if (!call.person || op === -1) throw Error('Invalid lobby command.');
  return {
    call, revision: String(revision), digest: commandDigest(call), deadline: Math.floor(now / 1000) + 10,
    id: 'id' in req ? req.id : crypto.randomUUID(), op: op === 7 ? 4 : op,
    code: req.action === 'create' ? inviteCode() : req.action === 'join' ? req.code : '', previous,
  };
}

export function lobbyIx(c: Pending) {
  const { owner, request: req, person } = c.call;
  if (!person) throw Error('Missing participant.');
  const mask = req.action === 'queue'
    ? req.stakes.reduce((bits, stake) => bits | (1 << ARENA_TIERS.indexOf(stake)), 0) : 0;
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: recorder, isSigner: true, isWritable: true },
      { pubkey: lobbyPda, isSigner: false, isWritable: true },
      { pubkey: permission, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      tag('global:matchmake'), number(BigInt(c.revision)), Buffer.from(c.digest,'hex'),
      number(BigInt(c.deadline)), Uint8Array.of(c.op), actor(owner),
      base58.decode(person.wallet), base58.decode(person.key), Buffer.from(c.id.replaceAll('-', ''), 'hex'),
      c.code ? Buffer.from(c.code) : Buffer.alloc(8), Uint8Array.of(mask),
      number('stake' in req ? stakeUnits(req.stake) : 0n), number(c.previous ? stakeUnits(c.previous) : 0n),
    ]),
  });
}

function member(b: Buffer): Member {
  return { actor: b.subarray(0,16).toString('hex'), wallet: base58.encode(b.subarray(16,48)),
    key: base58.encode(b.subarray(48,80)) };
}

function room(b: Buffer) {
  const id = uuid(b);
  const host = member(b.subarray(16));
  const guest = b.subarray(96,112).some(Boolean) ? member(b.subarray(96)) : null;
  const code = b.subarray(176,184).some(Boolean) ? b.subarray(176,184).toString('utf8') : null;
  const mask = b[184]!;
  const amount = b.readBigUInt64LE(185);
  const stake = amount ? decimal(String(amount)) : null;
  const until = [Number(b.readBigInt64LE(193)) * 1000, Number(b.readBigInt64LE(201)) * 1000];
  const expires = guest ? Math.min(...until) : until[0]!;
  if (!until.every(Number.isSafeInteger) || expires <= 0 || (code && !validArenaCode(code)) ||
      (stake && !arenaStake(stake)) || (code || guest ? mask !== 0 || !stake : !mask || mask > 15 || stake)) {
    throw Error('Invalid lobby reservation.');
  }
  return { id, host, guest, code, mask, stake, until, expires };
}

export function decodeLobby(account: BinaryAccount | undefined | null) {
  if (account?.owner !== profile.program || account.data[1] !== 'base64') throw Error('Lobby unavailable.');
  const b = Buffer.from(base64.decode(account.data[0]));
  const size = 209;
  if (b.length !== 102 + 32 * size || !b.subarray(0,8).equals(tag('account:Lobby')) ||
      !b.subarray(8,40).equals(recorder.toBuffer()) || b[40] !== 1 ||
      b[81]! >= errors.length || b.readUInt32LE(98) > 32) throw Error('Invalid private lobby.');
  return {
    revision: b.readBigUInt64LE(41), digest: b.subarray(49,81).toString('hex'),
    error: errors[b[81]!] ?? null, selected: uuid(b.subarray(82)),
    rooms: Array.from({ length: b.readUInt32LE(98) }, (_, i) => room(b.subarray(102 + size * i))),
  };
}
export type Ledger = ReturnType<typeof decodeLobby>;
export type Reservation = Ledger['rooms'][number];
