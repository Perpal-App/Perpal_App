/** @jest-environment node */
import { randomUUID } from 'node:crypto';

import { base58 } from '@scure/base';
import { Keypair } from '@solana/web3.js';

import { devRpc } from '@/integrations/perps-arena/devnetRpc';
import { fetchArenaPage } from '@/integrations/perps-arena/history';
import { readArenaReceipt, type HistoryTransaction } from '@/integrations/perps-arena/historyReceipt';
import { fundingTx, profile } from '@/integrations/perps-arena/instructions';

jest.mock('@/integrations/perps-arena/devnetRpc', () => ({ devRpc: jest.fn() }));
const rpc = jest.mocked(devRpc);
beforeEach(() => rpc.mockReset());

const key = () => Keypair.generate().publicKey.toBase58();
const signature = (i: number) => base58.encode(new Uint8Array(64).fill(i));
function locked() {
  const round = randomUUID();
  const host = key();
  const guest = key();
  const ix = fundingTx(round, '1.000001', {
    pair: [{ wallet: host, key: key() }, { wallet: guest, key: key() }],
    blockhash: key(), expires: 80, height: 1, index: 0,
  }).instructions[1]!;
  const token = (accountIndex: number, amount: string) => ({
    accountIndex, mint: profile.usdc, uiTokenAmount: { amount },
  });
  const tx: HistoryTransaction = {
    slot: 1, blockTime: 100,
    transaction: {
      signatures: [signature(1), signature(2)],
      message: {
        accountKeys: [...ix.keys.map(k => k.pubkey.toBase58()), profile.program],
        instructions: [{ programIdIndex: ix.keys.length, accounts: ix.keys.map((_, i) => i), data: base58.encode(ix.data) }],
      },
    },
    meta: {
      err: null, logMessages: [],
      preTokenBalances: [token(6, '2000001'), token(7, '1000001')],
      postTokenBalances: [token(6, '1000000'), token(7, '0'), token(4, '2000002')],
    },
  };
  return { tx, round, host, guest };
}

it('reads a joint lock using each signed player’s exact amount and distinguishes a failed attempt', () => {
  const { tx, round, host, guest } = locked();
  for (const wallet of [host, guest]) {
    expect(readArenaReceipt(tx, wallet, signature(1), null)).toMatchObject({
      event: 'stake', round, amount: '1000001', createdAtMs: 100000,
    });
  }
  expect(readArenaReceipt(tx, key(), signature(1), null)).toBeNull();
  expect(readArenaReceipt(tx, host, signature(2), null)).toBeNull();
  tx.meta.err = {};
  expect(readArenaReceipt(tx, guest, signature(1), null)).toMatchObject({ event: 'failed', amount: '0' });
  tx.transaction.signatures.pop();
  expect(readArenaReceipt(tx, guest, signature(1), null)).toBeNull();
});

it('excludes unrelated programs, mismatched escrow value and other token mints', () => {
  const { tx, host } = locked();
  const read = () => readArenaReceipt(tx, host, signature(1), null);
  tx.meta.postTokenBalances[2]!.uiTokenAmount.amount = '2000001';
  expect(read()).toBeNull();
  tx.meta.postTokenBalances[2]!.uiTokenAmount.amount = '2000002';
  tx.meta.preTokenBalances[0]!.mint = key();
  expect(read()).toBeNull();
  tx.meta.preTokenBalances[0]!.mint = profile.usdc;
  tx.transaction.message.accountKeys.pop();
  expect(read()).toBeNull();
});

it('checks the cluster before requesting wallet history', async () => {
  rpc.mockResolvedValueOnce('other');
  await expect(fetchArenaPage(key(), null, new AbortController().signal)).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('does not query wallet history after the screen closes', async () => {
  rpc.mockResolvedValueOnce(profile.genesis);
  const controller = new AbortController();
  const pending = fetchArenaPage(key(), null, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('pages without skipping transactions and can retry a partial page', async () => {
  const { tx, host } = locked();
  const entries = Array.from({ length: 9 }, (_, i) => ({ signature: signature(i + 1), slot: 1, blockTime: 100 }));
  rpc.mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce(entries);
  for (const entry of entries) {
    rpc.mockResolvedValueOnce({ ...tx, transaction: { ...tx.transaction, signatures: [entry.signature, signature(20)] } });
  }
  const signal = new AbortController().signal;
  const first = await fetchArenaPage(host, null, signal);
  expect(rpc).toHaveBeenCalledWith('getTransaction', [
    entries[0]!.signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 1 },
  ], signal);
  expect(first.receipts).toHaveLength(8);
  expect(first.before === entries[7]!.signature).toBe(true);
  rpc.mockReset().mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce(entries.slice(8)).mockResolvedValueOnce(null);
  const next = await fetchArenaPage(host, first.before, signal);
  expect(next.incomplete).toBe(true);
  expect(next.before === first.before).toBe(true);
});
