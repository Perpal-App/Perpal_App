/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { base58, base64 } from '@scure/base';
import { Keypair, type TransactionInstruction } from '@solana/web3.js';

import {
  accounts, actionPayoutIx, commitPayoutIx, payoutIx, profile, tag,
} from '../../../src/integrations/perps-arena/instructions';
import { readArenaReceipt } from '../../../src/integrations/perps-arena/historyReceipt';
import type { Pair, Quote } from '../../../src/integrations/perps-arena/funds';
import type { ArenaChain } from '../../../workers/gateway/src/arenaChain';
import { ArenaDeals, type Deal } from '../../../workers/gateway/src/arenaDeals';
import { ArenaDriver } from '../../../workers/gateway/src/arenaDriver';
import { verifyReceipt } from '../../../workers/gateway/src/arenaPayout';

const key = () => Keypair.generate().publicKey.toBase58();
const person = () => ({ key: key(), wallet: key() });

function fixture() {
  const id = randomUUID();
  const pair: Pair = [person(), person()];
  const now = Math.floor(Date.now()/1000) * 1000;
  const q: Quote = { pair, index: 0, height: 1, blockhash: key(), expires: now/1000 };
  const state = {
    id, pair, amount: '1', quote: q, funded: now - 75_000, phase: 'result',
    revision: 0, until: now, inputs: [null,null], score: null, marks: [], failures: 0,
  } as unknown as Deal;
  return { id, q, now, state };
}

function receipt(callback = true, outcome = 1) {
  const { id, q, state } = fixture();
  const ix = callback ? actionPayoutIx(id,q) : payoutIx(id,q);
  const keys = ix.keys.map(k => k.pubkey.toBase58());
  const programIdIndex = keys.indexOf(profile.program) >= 0 ? keys.indexOf(profile.program)
    : keys.push(profile.program) - 1;
  const action = { programIdIndex, accounts: ix.keys.map((_,i) => i), data: base58.encode(ix.data) };
  const token = (accountIndex: number, units: number) =>
    ({ accountIndex, mint: profile.usdc, uiTokenAmount: { amount: String(units) } });
  const data = Buffer.alloc(73);
  tag('event:Paid').copy(data);
  accounts(id).round.copy(data, 8);
  data[24] = outcome;
  const hostDue = outcome === 1 ? 2_000_000 : outcome === 2 ? 0 : 1_000_000;
  const guestDue = 2_000_000 - hostDue;
  [hostDue,guestDue,1_000_000_000,1_000_000_000,1_500_000,2_000_000]
    .forEach((value,i) => data.writeBigUInt64LE(BigInt(value), 25 + 8 * i));
  const logs = [
    'Program ' + profile.program + ' invoke [' + (callback ? 2 : 1) + ']',
    'Program log: Instruction: Payout' + (callback ? 'Action' : ''),
    'Program data: ' + base64.encode(data),
    'Program ' + profile.program + ' success',
  ];
  if (callback) {
    logs.unshift('Program ' + profile.protocol.delegation + ' invoke [1]');
    logs.push('Program ' + profile.protocol.delegation + ' success');
  }
  const sig = 'test-receipt';
  const tx = {
    slot: 45,
    transaction: { signatures: [sig], message: {
      accountKeys: callback ? [profile.protocol.delegation] : keys,
      instructions: callback ? [{ programIdIndex: 0, accounts: [], data: '' }] : [action],
    } },
    meta: {
      err: null, fee: 5000, logMessages: logs,
      loadedAddresses: { writable: callback ? keys : [], readonly: [] as string[] },
      innerInstructions: callback ? [{ index: 0, instructions: [{ ...action,
        programIdIndex: programIdIndex + 1, accounts: action.accounts.map(x => x+1) }] }] : [],
      preTokenBalances: [token(5, 2_000_000), token(7,0), token(8,0)],
      postTokenBalances: [token(7,hostDue), token(8,guestDue)],
    },
  };
  return { tx, state, sig, keys };
}

describe('Arena settlement history', () => {
  it.each([1, 2, 3, 4])('shows outcome %i for both wallets with direct and Magic Action payouts', outcome => {
    for (const magic of [true, false]) {
      const { tx, sig, state } = receipt(magic, outcome);
      const read = (wallet: string) => readArenaReceipt({ ...tx, blockTime: 90 }, wallet, sig, null);
      for (const [i, { wallet }] of state.pair.entries()) {
        const event = outcome === 3 ? 'tie' : outcome === 4 ? 'void' : outcome === i + 1 ? 'win' : 'loss';
        expect(read(wallet)).toMatchObject({
          event, createdAtMs: 90_000, round: state.id, stake: '1000000',
          amount: event === 'win' ? '2000000' : event === 'loss' ? '0' : '1000000',
        });
      }
      expect(read(key())).toBeNull();
    }
  });

  it('ignores a failed settlement, a different emitter and a missing credit', () => {
    const { tx, sig, state } = receipt();
    const read = () => readArenaReceipt({ ...tx, blockTime: null }, state.pair[0].wallet, sig, 90);
    expect(read()?.event).toBe('win');
    const invoke = tx.meta.logMessages[1]!;
    tx.meta.logMessages[1] = 'Program ' + key() + ' invoke [2]';
    expect(read()).toBeNull();
    tx.meta.logMessages[1] = invoke;
    const failed = { ...tx, blockTime: 90, meta: { ...tx.meta, err: {} } };
    expect(readArenaReceipt(failed, state.pair[0].wallet, sig, null)).toBeNull();
    tx.meta.postTokenBalances[0]!.uiTokenAmount.amount = '0';
    expect(read()).toBeNull();
    expect(readArenaReceipt({ ...tx, blockTime: 90 }, state.pair[1].wallet, sig, null)).toBeNull();
  });
});

describe('Arena Magic Action receipts', () => {
  it('recovers a v1 callback after the board closes without resending the payout', async () => {
    const { tx, sig, state, keys } = receipt();
    // v1 keeps every key inline. The old v0-only request fails with RPC -32015.
    tx.transaction.message.accountKeys.push(...keys);
    tx.meta.loadedAddresses.writable = [];
    const deals = Object.create(ArenaDeals.prototype) as ArenaDeals;
    deals.read = () => state;
    deals.save = () => undefined;
    const send = jest.fn();
    const chain = {
      read: async () => ({ value: [null] }),
      rpc: async (_per: boolean, method: string, args: unknown[]) => {
        if (method === 'getSignaturesForAddress') return [{ signature: sig, err: null }];
        if (method !== 'getTransaction' || args[0] !== sig ||
            (args[1] as { maxSupportedTransactionVersion: number }).maxSupportedTransactionVersion !== 1) {
          throw Error('Unsupported transaction version');
        }
        return { ...tx, version: 1 };
      },
      wallet: async () => ({ usdc: '2000000', lamports: '100000' }),
      send,
    } as unknown as ArenaChain;
    const driver = new ArenaDriver(deals, chain);
    state.failures = 3;
    state.issue = 'Connection delayed (Helius getTransaction -32015). Retrying from the last confirmed state.';
    await driver.run({ ...state });
    expect(state.phase).toBe('refresh');
    expect(state.payment?.amounts).toEqual(['2000000', '0']);
    expect(state.issue).toBeNull();
    await driver.run({ ...state });
    expect(state.phase).toBe('paid');
    expect(send).not.toHaveBeenCalled();
  });

  it.each([1, 2, 3, 4])('verifies the consumed pot and both amounts for outcome %i', outcome => {
    const { tx, sig, state } = receipt(true, outcome);
    const { payment } = verifyReceipt(state, sig, tx);
    const expected = outcome === 1 ? ['2000000','0'] : outcome === 2 ? ['0','2000000'] : ['1000000','1000000'];
    expect(payment.amounts).toEqual(expected);
    expect(payment.costs).toEqual(['250000','250000']);
    expect(payment.balances).toEqual([null,null]);
  });

  it('rejects substituted authority, log emitter, caller, missing credits and an unclosed pot', () => {
    const { tx, sig, state, keys } = receipt();
    const check = () => verifyReceipt(state, sig, tx);
    const escrow = keys[11]!;
    keys[11] = key();
    expect(check).toThrow();
    keys[11] = escrow;
    tx.transaction.message.accountKeys[0] = key();
    expect(check).toThrow();
    tx.transaction.message.accountKeys[0] = profile.protocol.delegation;
    const program = tx.meta.logMessages[1]!;
    tx.meta.logMessages[1] = 'Program ' + key() + ' invoke [2]';
    expect(check).toThrow();
    tx.meta.logMessages[1] = program;
    tx.meta.postTokenBalances.push(tx.meta.preTokenBalances[0]!);
    expect(check).toThrow();
    tx.meta.postTokenBalances.pop();
    tx.meta.postTokenBalances[0]!.uiTokenAmount.amount = '1999999';
    expect(check).toThrow();
  });

  it('retains the direct recovery receipt format', () => {
    const { tx, sig, state } = receipt(false, 4);
    expect(verifyReceipt(state, sig, tx).payment.amounts).toEqual(['1000000','1000000']);
  });

  it('waits for the result window, requests one callback and falls back only after a grace period', async () => {
    const { id, state, now, q } = fixture();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now - 1);
    const deals = Object.create(ArenaDeals.prototype) as ArenaDeals;
    deals.read = () => state;
    deals.save = () => undefined;
    const b = Buffer.alloc(480);
    tag('account:Board').copy(b);
    accounts(id).round.copy(b, 8);
    b.set(base58.decode(profile.recorder), 24);
    b.set(base58.decode(q.pair[0].key), 56);
    b.set(base58.decode(q.pair[1].key), 88);
    b.writeBigInt64LE(BigInt(state.funded / 1000),120);
    b.writeBigInt64LE(BigInt(now/1000 - 45),128);
    b.writeBigInt64LE(BigInt(now/1000 - 15),136);
    b[457] = 3;
    const sent: Buffer[] = [];
    const driver = new ArenaDriver(deals, {
      read: async (er: boolean) => ({ value: [{ owner: er ? profile.program : profile.protocol.delegation,
        data: [base64.encode(b),'base64'] }] }),
      latest: async () => ({ blockhash: q.blockhash }),
      tx: (ix: TransactionInstruction) => ix,
      send: async (_: boolean, ix: TransactionInstruction) => { sent.push(ix.data); },
    } as unknown as ArenaChain);
    try {
      await driver.run(state);
      expect(sent).toHaveLength(0);
      clock.mockReturnValue(now);
      await driver.run(state);
      expect(sent).toEqual([commitPayoutIx(id,q).data]);
      clock.mockReturnValue(now + 5_000);
      await driver.run(state);
      expect(sent).toHaveLength(1);
      clock.mockReturnValue(now + 11_000);
      await driver.run(state);
      expect(sent[1]).toEqual(tag('global:commit_round'));
    } finally { clock.mockRestore(); }
  });
});
