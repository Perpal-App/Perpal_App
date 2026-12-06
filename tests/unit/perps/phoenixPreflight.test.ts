/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { base64 } from '@scure/base';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';

import { signedSolanaRpcBatch } from '@/integrations/api/signedSolanaRpc';
import { quotePhoenixTransaction, unsignedBytes } from '@/integrations/perps/phoenix/phoenixTransactions';

jest.mock('@ellipsis-labs/rise', () => ({}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({}));
jest.mock('@/integrations/api/signedSolanaRpc', () => ({
  createSolanaSimulationDiagnostic: () => null,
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
