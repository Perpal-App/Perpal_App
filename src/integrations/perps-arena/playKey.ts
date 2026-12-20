import { ed25519 } from '@noble/curves/ed25519.js';
import { base58, base64 } from '@scure/base';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { accounts, actionTx, profile } from './instructions';
import type { Participant } from './funds';
import { sameOrder } from './game';
import type { ArenaSeat, ArenaRequest } from './protocol';

const opening = new Map<string, Promise<Participant>>();

function keyName(wallet: string) {
  return 'perpal.arena.devnet.v2.' + wallet;
}

export function arenaIdentity(wallet: string): Promise<Participant> {
  const name = keyName(wallet);
  const pending = opening.get(name);
  if (pending) return pending;
  const task = SecureStore.getItemAsync(name).then(async stored => {
    const seed = stored ? base64.decode(stored) : Crypto.getRandomBytes(32);
    try {
      if (!stored) await SecureStore.setItemAsync(name, base64.encode(seed));
      return { wallet, key: base58.encode(ed25519.getPublicKey(seed)) };
    } finally { seed.fill(0); }
  }).finally(() => { opening.delete(name); });
  opening.set(name, task);
  return task;
}

/** Prepare public addresses while players are setting up. No keys or signatures are prepared. */
export function prepareRound(id: string) {
  accounts(id);
}

/** Never accepts transaction bytes. Only the exact, tapped play instruction can be signed. */
export async function approveMove(
  person: Participant, seat: ArenaSeat | null | undefined,
  request: ArenaRequest, signal: AbortSignal,
) {
  if (request.action !== 'move' && request.action !== 'forfeit') return undefined;
  const f = seat?.funding;
  const me = f?.quote?.pair[f.quote.index];
  if (seat?.phase !== 'game' || request.id !== seat.id || !f?.moveHash || f.phase !== 'playing' ||
      seat.game.result || me?.wallet !== person.wallet || me.key !== person.key) throw Error('Game changed.');
  if (request.action === 'move' && BigInt(request.order.margin) > BigInt(seat.game.equity)) {
    throw Error('Insufficient paper margin.');
  }
  if (request.action === 'move' &&
      (request.timing !== 'start' || !seat.game.setup || seat.game.prices.length || !sameOrder(request.order, seat.game.setup.order) ||
        seat.game.sequence || seat.game.entries || seat.game.pending || seat.game.side)) throw Error('Setup changed.');
  const stored = await SecureStore.getItemAsync(keyName(person.wallet));
  if (!stored || signal.aborted) throw Error('Session ended.');
  const tx = request.action === 'move'
    ? actionTx(seat.id, person.key, f.moveHash, request.tick, request.sequence, request.move, request.order, request.timing)
    : actionTx(seat.id, person.key, f.moveHash, 0, 0, 'forfeit');
  if (tx.feePayer?.toBase58() !== profile.recorder) throw Error('Session ended.');
  const seed = base64.decode(stored);
  try {
    const bytes = tx.serializeMessage();
    const signature = ed25519.sign(bytes, seed);
    if (!ed25519.verify(signature, bytes, base58.decode(person.key))) throw Error('Invalid action.');
    return { signature: base64.encode(signature), blockhash: f.moveHash };
  } finally { seed.fill(0); }
}
