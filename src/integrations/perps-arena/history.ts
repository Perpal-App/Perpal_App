import { base58 } from '@scure/base';
import { PublicKey } from '@solana/web3.js';

import { devRpc } from './devnetRpc';
import { readArenaReceipt, type ArenaReceipt, type HistoryTransaction } from './historyReceipt';
import { ata, profile } from './instructions';

export type { ArenaReceipt };
export type ArenaPage = {
  readonly receipts: readonly ArenaReceipt[];
  readonly before: string | null;
  readonly incomplete: boolean;
};
type Entry = { signature: string; blockTime: number | null; slot: number };

const PAGE_SIZE = 8;
const commitment = 'confirmed';

export async function fetchArenaPage(
  wallet: string, before: string | null, signal: AbortSignal,
  until?: (receipt: ArenaReceipt) => boolean,
): Promise<ArenaPage> {
  const genesis = await devRpc<string>('getGenesisHash', [], signal);
  if (signal.aborted || genesis !== profile.genesis) throw Error('Arena history unavailable.');
  // Both USDC accounts are passed even when the recorder pays, including the player receiving zero.
  const address = ata(new PublicKey(wallet)).toBase58();
  const entries = await devRpc<Entry[]>('getSignaturesForAddress', [
    address, { commitment, limit: PAGE_SIZE + 1, ...(before ? { before } : {}) },
  ], signal);
  if (!Array.isArray(entries) || entries.length > PAGE_SIZE + 1 ||
      !entries.every(e => typeof e.signature === 'string' && e.signature.length <= 88 &&
        base58.decode(e.signature).length === 64 && Number.isSafeInteger(e.slot) && e.slot > 0)) {
    throw Error('Invalid Arena history.');
  }
  const receipts: ArenaReceipt[] = [];
  const page = entries.slice(0, PAGE_SIZE);
  // Limit public RPC concurrency. A partial read leaves the cursor on this page for a safe retry.
  for (let i = 0; i < page.length; i += 2) {
    if (signal.aborted) throw Error('History closed.');
    const results = await Promise.allSettled(page.slice(i, i + 2).map(async entry => {
      const tx = await devRpc<HistoryTransaction | null>('getTransaction', [
        entry.signature, { commitment, encoding: 'json', maxSupportedTransactionVersion: 0 },
      ], signal);
      if (!tx?.meta || tx.slot !== entry.slot) throw Error('Missing transaction.');
      return readArenaReceipt(tx, wallet, entry.signature, entry.blockTime);
    }));
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value) receipts.push(result.value);
    }
    if (until && receipts.some(until)) return { receipts, before: null, incomplete: false };
    if (results.some(result => result.status === 'rejected')) return { receipts, before, incomplete: true };
  }
  return { receipts, before: entries.length > PAGE_SIZE ? page.at(-1)!.signature : null, incomplete: false };
}
