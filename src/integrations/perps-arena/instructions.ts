import { sha256 } from '@noble/hashes/sha2.js';
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import profiles from '../../../programs/perps-arena/profiles.json';
import { type Quote, stakeUnits } from './funds';
import { isPaperOrder, type Move, type PaperOrder } from './game';

export const profile = profiles.devnet;
const dev = profile.protocol;
const programId = new PublicKey(profile.program);
const token = new PublicKey(dev.token);
const associated = new PublicKey(dev.associated);
const mint = new PublicKey(profile.usdc);
const validator = new PublicKey(profile.validator);
const delegation = new PublicKey(dev.delegation);
const permission = new PublicKey(dev.permission);
const recorder = new PublicKey(profile.recorder);
const system = SystemProgram.programId;
const text = (value: string) => Buffer.from(value, 'utf8');
const read = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
const write = (pubkey: PublicKey) => ({ ...read(pubkey), isWritable: true });
const sign = (pubkey: PublicKey, isWritable = true) => ({ pubkey, isSigner: true, isWritable });
const pda = (owner: PublicKey, ...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, owner)[0];
export const ata = (owner: PublicKey) => pda(associated, owner.toBytes(), token.toBytes(), mint.toBytes());
export const tag = (name: string) => Buffer.from(sha256(text(name)).subarray(0, 8));
const u64 = (value: bigint) => {
  const raw = new Uint8Array(8);
  new DataView(raw.buffer).setBigUint64(0, value, true);
  return raw;
};
const ix = (name: string, keys: TransactionInstruction['keys'], ...args: Uint8Array[]) =>
  new TransactionInstruction({ programId, keys, data: Buffer.concat([tag('global:' + name), ...args]) });

// Cache only public, deterministic round addresses. A bounded cache is also used
// by the shared Worker, where both opponents and the price clock use the same PDAs.
const addresses = new Map<string, ReturnType<typeof deriveAccounts>>();
function deriveAccounts(id: string) {
  const round = Buffer.from(id.replaceAll('-', ''), 'hex');
  if (round.length !== 16) throw new Error('Invalid round.');
  const board = pda(programId, text('round-v2'), round);
  const stake = pda(programId, text('stake-v2'), round);
  const pot = pda(programId, text('pot-v2'), round);
  const acl = pda(permission, text('permission:'), board.toBytes());
  return { board, stake, pot, acl, round };
}

export function accounts(id: string) {
  const known = addresses.get(id);
  if (known) return known;
  const derived = deriveAccounts(id);
  if (addresses.size >= 32) addresses.delete(addresses.keys().next().value!);
  addresses.set(id, derived);
  return derived;
}

export function fundingTx(id: string, amount: string, q: Quote) {
  const { round, stake, board, pot } = accounts(id);
  const [a, b] = q.pair;
  const host = new PublicKey(a.wallet);
  const guest = new PublicKey(b.wallet);
  const keys = [host, guest, new PublicKey(a.key), new PublicKey(b.key)];
  if (keys.some(k => !PublicKey.isOnCurve(k.toBytes()) || k.equals(recorder)) ||
      new Set(keys.map(k => k.toBase58())).size !== 4) throw new Error('Invalid players.');
  const tx = new Transaction({ feePayer: host, recentBlockhash: q.blockhash });
  return tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
    ix('lock_stakes', [
      sign(host), sign(guest), write(stake), write(board), write(pot), read(mint),
      write(ata(host)), write(ata(guest)), read(token), read(system),
    ], round, u64(stakeUnits(amount)), u64(BigInt(q.expires)), keys[2]!.toBytes(), keys[3]!.toBytes()),
    ix('delegate_game', [
      sign(host), sign(guest), write(stake), write(pda(programId, text('buffer'), board.toBytes())),
      write(pda(delegation, text('delegation'), board.toBytes())),
      write(pda(delegation, text('delegation-metadata'), board.toBytes())),
      write(board), read(programId), read(delegation), read(system),
    ]),
  );
}

export function actionTx(
  id: string, key: string, blockhash: string, tick: number, sequence: number, move: Move | 'forfeit',
  order?: PaperOrder, timing?: 'next' | 'start',
) {
  const { board, acl } = accounts(id);
  const action = { long: 1, short: 2, close: 3, reverse: 4, forfeit: 5 }[move];
  if (timing === 'start' && (tick !== 0 || sequence !== 0 || !order || (move !== 'long' && move !== 'short'))) {
    throw Error('Invalid first-mark instruction.');
  }
  if (timing && (move === 'forfeit' || ((move === 'long' || move === 'short') && !order))) {
    throw Error('Invalid next-mark instruction.');
  }
  const flag = timing === 'start' ? 32 : timing === 'next' ? 16 : 0;
  const data = move === 'forfeit' ? [0, 0, action] : [tick, sequence, action + flag];
  const keys = [sign(recorder), sign(new PublicKey(key), false), write(board), read(acl)];
  if (order && (!isPaperOrder(order) || (move !== 'long' && move !== 'short'))) throw Error('Invalid paper order.');
  return new Transaction({ feePayer: recorder, recentBlockhash: blockhash }).add(order
    ? ix('place', keys, Uint8Array.from(data), u64(BigInt(order.margin)), Uint8Array.of(order.leverage))
    : ix('play', keys, Uint8Array.from(data)));
}

export function controlIx(id: string, operation: 'open_round' | 'commit_round') {
  const { board, acl } = accounts(id);
  return ix(operation, [
    sign(recorder), write(board), write(acl), write(new PublicKey(dev.vault)), read(new PublicKey(dev.magic)),
    read(permission), write(new PublicKey(dev.context)),
    write(pda(delegation, text('magic-fee-vault'), validator.toBytes())),
  ]);
}

export function tickIx(id: string, index: number, mark: { price: string; slot: number; at: number }) {
  const { board, acl } = accounts(id);
  return ix('tick', [sign(recorder), write(board), read(acl)], Uint8Array.of(index),
    u64(BigInt(mark.slot)), u64(BigInt(mark.price)), u64(BigInt(Math.floor(mark.at / 1_000))));
}

export function payoutIx(id: string, q: Quote) {
  const { board, stake, pot } = accounts(id);
  const host = new PublicKey(q.pair[0].wallet);
  const guest = new PublicKey(q.pair[1].wallet);
  return ix('payout', [
    sign(recorder), write(host), write(guest), write(stake), write(board), write(pot),
    read(mint), write(ata(host)), write(ata(guest)), read(token),
  ]);
}
