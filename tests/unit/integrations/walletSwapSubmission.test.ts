/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { base58, base64 } from '@scure/base';
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readPendingTradeAction, removePendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { signAndSubmitVersionedTransaction } from '@/integrations/solana/signedVersionedTransaction';

jest.mock('@/integrations/api/signedSolanaRpc', () => ({
  ...jest.requireActual('@/integrations/api/signedSolanaRpc'),
  signedSolanaRpc: jest.fn(),
}));
jest.mock('@/integrations/perps/tradeActionStorage', () => ({
  readPendingTradeAction: jest.fn(),
  removePendingTradeAction: jest.fn(),
}));
jest.mock('@/integrations/observability/tradeTiming', () => ({ logTradeTiming: jest.fn() }));

const rpc = jest.mocked(signedSolanaRpc);
const readPending = jest.mocked(readPendingTradeAction);
const wallet = Keypair.fromSeed(new Uint8Array(32).fill(1));
const destination = Keypair.fromSeed(new Uint8Array(32).fill(2)).publicKey;
const owner = wallet.publicKey.toBase58();
const rpcUrl = 'https://example.test/rpc';
const signer = { publicKey: destination.toBytes(), sign: jest.fn() };
const idempotencyKey = 'test-swap';

function transaction() {
  return new VersionedTransaction(new TransactionMessage({
    payerKey: wallet.publicKey,
    recentBlockhash: destination.toBase58(),
    instructions: [SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: destination, lamports: 1 })],
  }).compileToV0Message());
}

function checkpoint(skipBroadcastPreflight = false) {
  const tx = transaction();
  tx.sign([wallet]);
  return {
    owner, provider: 'wallet' as const, kind: 'conversion' as const, version: 1 as const,
    amountBaseUnits: '1', idempotencyKey, lastValidBlockHeight: 22, expiresAtMs: Date.now() + 10_000,
    updatedAtMs: Date.now(), signature: base58.encode(tx.signatures[0]!),
    signedTransactionBase64: base64.encode(tx.serialize()),
    ...(skipBroadcastPreflight ? { skipBroadcastPreflight: true as const } : {}),
  };
}

beforeEach(() => jest.resetAllMocks());

it('validates before signing, then checkpoints before broadcasting without duplicate preflight', async () => {
  const lifetime = { blockhash: wallet.publicKey.toBase58(), lastValidBlockHeight: 42 };
  const validateBeforeSigning = jest.fn(async () => lifetime);
  const signTransaction = jest.fn(async (tx: VersionedTransaction) => {
    expect(validateBeforeSigning).toHaveBeenCalledTimes(1);
    expect(tx.message.recentBlockhash).toBe(lifetime.blockhash);
    tx.sign([wallet]);
    return tx;
  });
  const onSigned = jest.fn(async (_signature: string, _bytes: string, _lastValidBlockHeight: number) => {});
  rpc.mockImplementationOnce(async ({ params }) => {
    const [signature, bytes, lastValidBlockHeight] = onSigned.mock.calls[0] ?? [];
    expect(lastValidBlockHeight).toBe(lifetime.lastValidBlockHeight);
    expect(params).toEqual([bytes, {
      encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: true,
    }]);
    return signature;
  });
  await expect(signAndSubmitVersionedTransaction({
    idempotencyKey, owner, rpcUrl, signer, transaction: transaction(), reviewedFeeLamports: 5_000n,
    transactionAuthority: { publicKey: wallet.publicKey.toBytes(), signTransaction },
    onSigned, validateBeforeSigning, waitForConfirmation: false, providerMaxRetries: null,
  })).resolves.toMatchObject({ status: 'submitted' });
  expect(signTransaction).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.map(([request]) => request.method)).toEqual(['sendTransaction']);
});

it('checks the recent status cache without rebroadcasting during active relay', async () => {
  const record = checkpoint(true);
  readPending.mockResolvedValue(record);
  rpc.mockResolvedValueOnce({ value: [null] });
  await expect(reconcilePendingTradeAction({
    owner, provider: 'wallet', rpcUrl, signer, isSwapRelayActive: () => true,
  })).resolves.toBe('pending');
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith(expect.objectContaining({
    method: 'getSignatureStatuses', params: [[record.signature], { searchTransactionHistory: false }],
  }));
  expect(removePendingTradeAction).not.toHaveBeenCalled();
});

it.each([false, true])('recovers the same RPC request when skipPreflight was %s', async (skipPreflight) => {
  const record = checkpoint(skipPreflight);
  readPending.mockResolvedValue(record);
  rpc.mockResolvedValueOnce({ value: [null] })
    .mockResolvedValueOnce({ blockHeight: 22, absoluteSlot: 37 })
    .mockResolvedValueOnce(record.signature);
  await expect(reconcilePendingTradeAction({ owner, provider: 'wallet', rpcUrl, signer })).resolves.toBe('pending');
  expect(rpc).toHaveBeenLastCalledWith(expect.objectContaining({
    method: 'sendTransaction', idempotencyKey,
    params: [record.signedTransactionBase64, {
      encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight,
    }],
  }));
});
