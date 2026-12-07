/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { base64 } from '@scure/base';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';

import { signedSolanaRpc, signedSolanaRpcBatch } from '@/integrations/api/signedSolanaRpc';
import { quotePhoenixIsolatedRent } from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import { toPhoenixSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  isPhoenixPreflightCurrent, phoenixPriorityMicroLamports, verifyPhoenixSignedClose,
} from '@/integrations/perps/phoenix/phoenixOrderPreflight';
import { fetchFreshPhoenixPortfolio } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { phoenixTraderRevision } from '@/integrations/perps/phoenix/phoenixTraderLive';
import { quotePhoenixTransaction, unsignedBytes } from '@/integrations/perps/phoenix/phoenixTransactions';
import { PhoenixInsufficientSolError } from '@/integrations/perps/phoenix/phoenixOrderValidation';

jest.mock('@ellipsis-labs/rise', () => ({
  MarginType: { Isolated: 'isolated' },
  toMaxPositions: () => 1,
}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({}));
jest.mock('@/integrations/perps/phoenix/phoenixPortfolio', () => ({ fetchFreshPhoenixPortfolio: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixTraderLive', () => ({ phoenixTraderRevision: jest.fn() }));
jest.mock('@/integrations/api/signedSolanaRpc', () => ({
  createSolanaSimulationDiagnostic: () => null,
  signedSolanaRpc: jest.fn(),
  signedSolanaRpcBatch: jest.fn(),
}));

const batch = jest.mocked(signedSolanaRpcBatch);
const owner = Keypair.fromSeed(new Uint8Array(32).fill(1)).publicKey;
const to = Keypair.fromSeed(new Uint8Array(32).fill(2)).publicKey;
const rpc = { rpcUrl: 'https://example.test/rpc', signer: { publicKey: owner.toBytes(), sign: jest.fn() } };

function transaction() {
  return new Transaction({ feePayer: owner, recentBlockhash: to.toBase58() })
    .add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: to, lamports: 7n }));
}

it('quotes live isolated account rent without simulating an underfunded registration', async () => {
  const read = jest.mocked(signedSolanaRpc);
  read.mockResolvedValueOnce(2_072_640).mockResolvedValueOnce({ value: 2_001_712 });

  await expect(quotePhoenixIsolatedRent({ ...rpc, feePayer: owner.toBase58() })).rejects.toBeInstanceOf(PhoenixInsufficientSolError);
  expect(read).toHaveBeenCalledWith(expect.objectContaining({
    method: 'getMinimumBalanceForRentExemption', params: [280, { commitment: 'confirmed' }],
  }));
  expect(batch).not.toHaveBeenCalled();
});

it('recognizes a system transfer shortfall during full Phoenix preflight', async () => {
  batch.mockResolvedValueOnce([
    { ok: true, value: { value: 5_000 } },
    { ok: true, value: { value: {
      err: { InstructionError: [0, { Custom: 1 }] },
      logs: ['Transfer: insufficient lamports 1996712, need 2072640'],
    } } },
  ]);

  await expect(quotePhoenixTransaction(transaction(), rpc)).rejects.toBeInstanceOf(PhoenixInsufficientSolError);
});

it('uses a recent priority fee median and caps the total under the reviewed network ceiling', () => {
  expect(phoenixPriorityMicroLamports([0, 400, 1_000, Number.NaN, -10])).toBe(400n);
  expect(phoenixPriorityMicroLamports([])).toBe(0n);
  const capped = phoenixPriorityMicroLamports([1_000_000]);
  expect((capped * 1_400_000n + 999_999n) / 1_000_000n + 5_000n).toBeLessThanOrEqual(10_000n);
});

it('discards a prebuilt order when collateral state, market, price bound, or expiry changes', () => {
  const now = Date.now();
  const execution = {
    plan: { symbol: 'SOL', orderType: 'market', slippagePercent: '0.5', markPrice: '100', signedSide: 'bid', reduceOnly: false },
    revision: 'trader-revision', validUntilMs: now + 8_000,
  } as const;
  const mark = (symbol: string, price: number) => {
    const snapshot = toPhoenixSnapshot(symbol, {
      timestamp: BigInt(now), markPrice: price, oraclePrice: price, prevDayMarkPrice: price,
      dayVolumeUsd: 0, openInterest: 0, currentFundingRate: 0,
    });
    if (snapshot === null) throw new Error('Test mark unavailable.');
    return snapshot;
  };
  expect(isPhoenixPreflightCurrent(execution, mark('SOL', 100.5), execution.revision, now)).toBe(true);
  expect(isPhoenixPreflightCurrent(execution, mark('SOL', 100.51), execution.revision, now)).toBe(false);
  expect(isPhoenixPreflightCurrent(execution, mark('BTC', 100), execution.revision, now)).toBe(false);
  expect(isPhoenixPreflightCurrent(execution, mark('SOL', 100), 'other-revision', now)).toBe(false);
  expect(isPhoenixPreflightCurrent(execution, mark('SOL', 100), execution.revision, now + 8_000)).toBe(false);
  const protectedOrder = { ...execution, plan: { ...execution.plan,
    takeProfit: { clientOrderId: 'tp', stopPrice: '100.30' }, stopLoss: { clientOrderId: 'sl', stopPrice: '99.70' },
  } };
  expect(isPhoenixPreflightCurrent(protectedOrder, mark('SOL', 100.20), execution.revision, now)).toBe(true);
  expect(isPhoenixPreflightCurrent(protectedOrder, mark('SOL', 100.30), execution.revision, now)).toBe(false);
  expect(isPhoenixPreflightCurrent(protectedOrder, mark('SOL', 99.70), execution.revision, now)).toBe(false);
  const close = { ...execution, plan: { ...execution.plan, reduceOnly: true } };
  expect(isPhoenixPreflightCurrent(close, mark('SOL', 100), close.revision, now)).toBe(true);
  expect(isPhoenixPreflightCurrent({ ...close, revision: null }, mark('SOL', 100), null, now)).toBe(false);
});

it('allows a signed close after the prebuild expires within its approved price and deadline', async () => {
  const now = Date.now();
  const signatureDelayMs = 13_400;
  const startedAtMs = now - signatureDelayMs;
  const revision = 'unchanged-position';
  const plan = {
    symbol: 'SOL', side: 'long', orderType: 'market', amount: '0.1', isolated: null,
    positionSequenceNumber: '1', slippagePercent: '0.5', markPrice: '100', signedSide: 'ask',
    reduceOnly: true, expiresAtMs: startedAtMs + 30_000,
  } as const;
  const mark = (price: number) => toPhoenixSnapshot('SOL', {
    timestamp: BigInt(now), markPrice: price, oraclePrice: price, prevDayMarkPrice: price,
    dayVolumeUsd: 0, openInterest: 0, currentFundingRate: 0,
  });
  jest.mocked(phoenixTraderRevision).mockReturnValue(revision);
  expect(isPhoenixPreflightCurrent({ plan, revision, validUntilMs: startedAtMs + 8_000 }, mark(99.8), revision, now))
    .toBe(false);
  const input = { account: 'owner', apiOrigin: 'https://example.test', plan, revision, readMarketMark: () => mark(99.8) };
  await expect(verifyPhoenixSignedClose(input)).resolves.toBeUndefined();
  expect(fetchFreshPhoenixPortfolio).not.toHaveBeenCalled();
  await expect(verifyPhoenixSignedClose({ ...input, readMarketMark: () => mark(99.49) }))
    .rejects.toThrow('beyond the reviewed limit');
  await expect(verifyPhoenixSignedClose({ ...input, plan: { ...plan, expiresAtMs: now } }))
    .rejects.toThrow('The quote expired');
});

it('prices and simulates the same reviewed transaction in one signed batch', async () => {
  const tx = transaction();
  batch.mockResolvedValueOnce([
    { ok: true, value: { value: 5_000 } },
    { ok: true, value: { value: { err: null, accounts: [{ lamports: 12 }] } } },
  ]);

  await expect(quotePhoenixTransaction(tx, rpc, [to.toBase58()]))
    .resolves.toEqual({ feeLamports: 5_000n, accountLamports: [12n] });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch).toHaveBeenCalledWith({
    ...rpc,
    requests: [
      { method: 'getFeeForMessage', params: [base64.encode(tx.serializeMessage()), { commitment: 'confirmed' }] },
      { method: 'simulateTransaction', params: [base64.encode(unsignedBytes(tx)), {
        sigVerify: false, encoding: 'base64', commitment: 'confirmed',
        accounts: { encoding: 'base64', addresses: [to.toBase58()] },
      }] },
    ],
  });
});

it('refuses a valid fee when simulation rejects the transaction or returns no result', async () => {
  batch.mockResolvedValueOnce([
    { ok: true, value: { value: 5_000 } },
    { ok: true, value: { value: { err: { InsufficientFundsForRent: { account_index: 0 } } } } },
  ]).mockResolvedValueOnce([{ ok: true, value: { value: 5_000 } }]);

  await expect(quotePhoenixTransaction(transaction(), rpc)).rejects.toThrow('Add SOL for fees and rent.');
  await expect(quotePhoenixTransaction(transaction(), rpc)).rejects.toThrow('Transaction simulation unavailable.');
});
