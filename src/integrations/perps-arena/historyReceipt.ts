import { base58, base64 } from '@scure/base';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { accounts, ata, profile, tag } from './instructions';

export type ArenaReceipt = {
  readonly event: 'stake' | 'failed' | 'win' | 'loss' | 'tie' | 'void';
  readonly round: string;
  readonly signature: string;
  readonly createdAtMs: number;
  /** Unsigned base units. Losses have no second debit at settlement. */
  readonly amount: string;
  readonly stake: string;
};

type Instruction = { programIdIndex: number; accounts: number[]; data: string };
type Balance = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };
export type HistoryTransaction = {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: string[]; instructions: Instruction[] };
  };
  meta: {
    err: unknown;
    loadedAddresses?: { writable: string[]; readonly: string[] };
    innerInstructions?: { index: number; instructions: Instruction[] }[] | null;
    preTokenBalances: Balance[];
    postTokenBalances: Balance[];
    logMessages: string[] | null;
  };
};

const lock = tag('global:lock_stakes');
const payout = base58.encode(tag('global:payout'));
const callback = base58.encode(tag('global:payout_action'));
const paid = tag('event:Paid');
const roundId = (bytes: Uint8Array) => Buffer.from(bytes.subarray(8, 24)).toString('hex')
  .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const units = (bytes: Uint8Array, offset: number) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(offset, true);

function balance(rows: Balance[], index: number) {
  const row = rows.find(t => t.accountIndex === index && t.mint === profile.usdc);
  return row && /^\d{1,20}$/.test(row.uiTokenAmount.amount) ? BigInt(row.uiTokenAmount.amount) : null;
}

// A transaction can carry arbitrary logs from other programs. Accept only the Arena program's
// own event, at the expected depth for a standalone payout or a Magic Action.
function paymentLogs(lines: string[], magic: boolean) {
  const stack: string[] = [];
  const events: Uint8Array[] = [];
  for (const line of lines) {
    const invoke = /^Program (\w+) invoke \[(\d+)\]$/.exec(line);
    const end = /^Program (\w+) (success|failed:)/.exec(line);
    if (invoke) {
      if (Number(invoke[2]) !== stack.length + 1) return [];
      stack.push(invoke[1]!);
    } else if (end) {
      if (stack.pop() !== end[1]) return [];
    } else if (stack.at(-1) === profile.program && line.startsWith('Program data: ') &&
        (magic ? stack.length === 2 && stack[0] === profile.protocol.delegation : stack.length === 1)) {
      const bytes = base64.decode(line.slice(14));
      if (bytes.length === 73 && paid.every((b, i) => bytes[i] === b)) events.push(bytes);
    }
  }
  return stack.length ? [] : events;
}

/** Read only wallet-facing escrow instructions. Phoenix paper positions and PER ticks never
 * move wallet USDC. The same settlement is viewed from either player's account, even at zero. */
export function readArenaReceipt(
  tx: HistoryTransaction, wallet: string, signature: string, blockTime: number | null,
): ArenaReceipt | null {
  const { meta, transaction, slot } = tx;
  const time = (tx.blockTime ?? blockTime ?? 0) * 1_000;
  if (!meta || !Number.isSafeInteger(slot) || slot <= 0 || !Number.isSafeInteger(time) ||
      time <= 0 || time > 8.64e15 || transaction.signatures[0] !== signature) return null;
  const { accountKeys, instructions } = transaction.message;
  const keys = [...accountKeys, ...meta.loadedAddresses?.writable ?? [], ...meta.loadedAddresses?.readonly ?? []];
  const program = (ix: Instruction) => keys[ix.programIdIndex] === profile.program;
  const inner = meta.innerInstructions?.flatMap(group =>
    keys[instructions[group.index]?.programIdIndex ?? -1] === profile.protocol.delegation
      ? group.instructions.filter(ix => program(ix) && ix.data === callback) : []) ?? [];
  const direct = instructions.filter(program);
  if (!direct.length && !inner.length) return null;

  const token = ata(new PublicKey(wallet)).toBase58();
  for (const ix of [...direct, ...inner]) {
    const magic = inner.includes(ix);
    const settling = magic || ix.data === payout;
    const data = base58.decode(ix.data);
    if (!settling && (data.length !== 104 || !lock.every((b, i) => data[i] === b))) continue;
    const indices = ix.accounts.slice(settling && !magic ? 1 : 0);
    const addresses = indices.map(i => keys[i]);
    const side = addresses[0] === wallet ? 0 : addresses[1] === wallet ? 1 : null;
    if (side === null || addresses[0] === addresses[1] || addresses[5] !== profile.usdc ||
        addresses[6 + side] !== token || addresses[8] !== profile.protocol.token) continue;
    const matchesRound = (id: string) => {
      const { stake, board, pot } = accounts(id);
      return addresses[2] === stake.toBase58() && addresses[3] === board.toBase58() &&
        addresses[4] === pot.toBase58();
    };
    const base = { signature, createdAtMs: time };
    const pot = indices[4]!;
    const moved = (seat: number) => {
      const index = indices[6 + seat]!;
      const before = balance(meta.preTokenBalances, index);
      const after = balance(meta.postTokenBalances, index);
      return before === null || after === null ? null : after - before;
    };
    if (!settling) {
      const round = roundId(data);
      const stake = units(data, 24);
      if (stake < 1_000_000n || !matchesRound(round) ||
          !indices.slice(0, 2).every(i => i < transaction.signatures.length)) continue;
      if (meta.err != null) return { ...base, round, event: 'failed', amount: '0', stake: String(stake) };
      if (meta.err !== null || moved(0) !== -stake || moved(1) !== -stake ||
          balance(meta.postTokenBalances, pot) !== 2n * stake) continue;
      return { ...base, round, event: 'stake', amount: String(stake), stake: String(stake) };
    }

    if (magic && (addresses[9] !== profile.program || addresses[10] !== profile.recorder)) continue;
    if (meta.err !== null || meta.postTokenBalances.some(t => t.accountIndex === pot)) continue;
    const events = paymentLogs(meta.logMessages ?? [], magic).filter(bytes => matchesRound(roundId(bytes)));
    const bytes = events[0];
    if (!bytes || events.length !== 1) continue;
    const outcome = bytes[24]!;
    const host = units(bytes, 25);
    const guest = units(bytes, 33);
    const total = host + guest;
    const stake = total / 2n;
    const escrow = balance(meta.preTokenBalances, pot);
    if (outcome < 1 || outcome > 4 || stake < 1_000_000n || total !== 2n * stake ||
        escrow === null || escrow < total || host !== (outcome === 1 ? total : outcome === 2 ? 0n : stake)) continue;
    // Validate both sides even when this wallet lost. A zero credit alone proves no payout.
    const hostCredit = moved(0);
    const guestCredit = moved(1);
    if (hostCredit === null || hostCredit < host || guestCredit === null || guestCredit < guest) continue;
    const due = side === 0 ? host : guest;
    const event = outcome === 3 ? 'tie' : outcome === 4 ? 'void' : due === 0n ? 'loss' : 'win';
    return { ...base, round: roundId(bytes), event, amount: String(due), stake: String(stake) };
  }
  return null;
}
