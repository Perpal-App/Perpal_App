/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { base58, base64 } from '@scure/base';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';

import { signedSolanaRpc, SolanaRpcError } from '@/integrations/api/signedSolanaRpc';
import { signAndSubmitPhoenixTransaction } from '@/integrations/perps/phoenix/phoenixTransactionSigner';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readPendingTradeAction, removePendingTradeAction } from '@/integrations/perps/tradeActionStorage';

jest.mock('@/integrations/api/signedSolanaRpc', () => ({
  ...jest.requireActual('@/integrations/api/signedSolanaRpc'),
  signedSolanaRpc: jest.fn(),
}));
jest.mock('@/integrations/observability/clientTelemetry', () => ({ recordClientTelemetry: jest.fn() }));
jest.mock('@/integrations/perps/tradeActionStorage', () => ({
  readPendingTradeAction: jest.fn(),
  removePendingTradeAction: jest.fn(),
}));

const rpc = jest.mocked(signedSolanaRpc);
const readPending = jest.mocked(readPendingTradeAction);
const main = Keypair.fromSeed(new Uint8Array(32).fill(1));
const gateway = Keypair.fromSeed(new Uint8Array(32).fill(2));
const destination = Keypair.fromSeed(new Uint8Array(32).fill(3)).publicKey;
const owner = main.publicKey.toBase58();
const rpcUrl = 'https://example.test/rpc';
const idempotencyKey = 'wallet-trade';

function transaction(lamports: bigint): Transaction {
  return new Transaction({ feePayer: main.publicKey, recentBlockhash: gateway.publicKey.toBase58() })
    .add(SystemProgram.transfer({ fromPubkey: main.publicKey, toPubkey: destination, lamports }));
}

function request(tx: Transaction, signal?: AbortSignal) {
  const reviewed = transaction(7n).serializeMessage();
  return {
    feePayerAddress: owner, tradingOwnerAddress: owner, idempotencyKey, rpcUrl,
    operation: 'phoenix_order' as const,
    ...(signal === undefined ? {} : { signal }),
    requestSigner: { publicKey: gateway.publicKey.toBytes(), sign: jest.fn<Promise<Uint8Array>, [Uint8Array]>() },
    publicSigner: { publicKey: main.publicKey.toBytes(), signTransaction: jest.fn(async (unsigned: Transaction) => {
      unsigned.partialSign(main);
      return unsigned;
    }) },
    unsignedTransaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
    verifyTransaction: (unsigned: Transaction) => {
      if (!unsigned.serializeMessage().equals(reviewed)) throw new Error('Reviewed amount changed.');
    },
    onSigned: jest.fn<Promise<void>, [string, string]>().mockResolvedValue(undefined),
  };
}

beforeEach(() => jest.clearAllMocks());

it('signs with the wallet once and saves the exact bytes before submission', async () => {
  const input = request(transaction(7n));
  rpc.mockResolvedValueOnce({ value: true });
  rpc.mockImplementationOnce(async ({ params, timeoutMs }) => {
    const [signature, bytes] = input.onSigned.mock.calls[0] ?? [];
    expect(params).toEqual([bytes, expect.anything()]);
    expect(timeoutMs).toBe(5_000);
    return signature;
  });
  rpc.mockResolvedValueOnce({ value: [{ err: null, confirmationStatus: 'confirmed' }] });
  await expect(signAndSubmitPhoenixTransaction(input)).resolves.toMatchObject({ status: 'confirmed' });
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(input.requestSigner.sign).not.toHaveBeenCalled();
});

it('returns a submitted order after the foreground budget without signing or broadcasting again', async () => {
  jest.useFakeTimers();
  try {
    const input = request(transaction(7n));
    rpc.mockResolvedValueOnce({ value: true });
    rpc.mockImplementationOnce(async () => input.onSigned.mock.calls[0]?.[0]);
    rpc.mockResolvedValue({ value: [{ err: null, confirmationStatus: 'processed' }] });

    const submission = signAndSubmitPhoenixTransaction(input);
    await jest.advanceTimersByTimeAsync(4_000);

    await expect(submission).resolves.toMatchObject({ status: 'submitted' });
    expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls.filter(([call]) => call.method === 'sendTransaction')).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith(expect.objectContaining({
      method: 'getSignatureStatuses',
      params: [expect.anything(), { searchTransactionHistory: false }],
    }));
  } finally {
    jest.useRealTimers();
  }
});

it('returns at acknowledgement on the live path and skips duplicate preflight', async () => {
  const input = {
    ...request(transaction(7n)),
    waitForConfirmation: false,
    skipBroadcastPreflight: true as const,
  };
  rpc.mockResolvedValueOnce({ value: true }).mockResolvedValueOnce({ value: { err: null } });
  rpc.mockImplementationOnce(async () => input.onSigned.mock.calls[0]?.[0]);

  await expect(signAndSubmitPhoenixTransaction(input)).resolves.toMatchObject({ status: 'submitted' });
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenLastCalledWith(expect.objectContaining({
    method: 'sendTransaction',
    params: [expect.any(String), { encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: true }],
  }));
  expect(rpc.mock.calls.map(([call]) => call.method)).toEqual(['isBlockhashValid', 'simulateTransaction', 'sendTransaction']);
  expect(rpc.mock.calls[1]?.[0].params).toEqual([input.onSigned.mock.calls[0]?.[1], {
    commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: false, sigVerify: true,
  }]);
});

it.each([
  ['BlockhashNotFound', 'blockhash_expired'],
  ['InsufficientFundsForFee', 'insufficient_sol'],
])('surfaces %s after wallet approval and before checkpointing or submitting', async (err, code) => {
  const input = { ...request(transaction(7n)), skipBroadcastPreflight: true as const };
  rpc.mockResolvedValueOnce({ value: true }).mockResolvedValueOnce({ value: { err } });
  await expect(signAndSubmitPhoenixTransaction(input)).rejects.toMatchObject({ code });
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(input.onSigned).not.toHaveBeenCalled();
  expect(rpc.mock.calls.map(([call]) => call.method)).toEqual(['isBlockhashValid', 'simulateTransaction']);
});

it('hands an acknowledgement timeout to recovery with the original signed transaction', async () => {
  const input = request(transaction(7n));
  rpc.mockResolvedValueOnce({ value: true })
    .mockRejectedValueOnce(new SolanaRpcError('Timed out', 'gateway_timeout'));

  const result = await signAndSubmitPhoenixTransaction(input);

  const [signature, bytes] = input.onSigned.mock.calls[0] ?? [];
  expect(result).toEqual({ signature, status: 'unknown' });
  expect(rpc).toHaveBeenLastCalledWith(expect.objectContaining({
    method: 'sendTransaction', idempotencyKey, params: [bytes, expect.anything()],
  }));
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(2);
});

it('keeps an already preflighted order recoverable when a broadcast node rejects the request', async () => {
  const input = { ...request(transaction(7n)), skipBroadcastPreflight: true as const, onSubmissionRejected: jest.fn() };
  rpc.mockResolvedValueOnce({ value: true }).mockResolvedValueOnce({ value: { err: null } })
    .mockRejectedValueOnce(new SolanaRpcError('RPC unhealthy', 'rpc_-32005'));
  await expect(signAndSubmitPhoenixTransaction(input)).resolves.toMatchObject({ status: 'unknown' });
  expect(input.onSubmissionRejected).not.toHaveBeenCalled();
});

it('rejects a different amount and an aborted approval before prompting the wallet', async () => {
  const controller = new AbortController();
  controller.abort();
  const tampered = request(transaction(8n));
  const aborted = request(transaction(7n), controller.signal);
  rpc.mockResolvedValue({ value: true });
  await expect(signAndSubmitPhoenixTransaction(tampered)).rejects.toThrow('Reviewed amount changed.');
  await expect(signAndSubmitPhoenixTransaction(aborted)).rejects.toThrow('cancelled before signing');
  expect(tampered.publicSigner.signTransaction).not.toHaveBeenCalled();
  expect(aborted.publicSigner.signTransaction).not.toHaveBeenCalled();
});

it.each([false, true])('rebroadcasts original bytes and only skips proven preflight (%s)', async (preflighted) => {
  const tx = transaction(7n);
  tx.sign(main);
  const signature = base58.encode(tx.signature!);
  const signedTransactionBase64 = base64.encode(tx.serialize());
  readPending.mockResolvedValue({ owner, provider: 'phoenix', kind: 'phoenix-order',
    amountBaseUnits: '0', expiresAtMs: 1, updatedAtMs: 0, version: 1,
    signature, signedTransactionBase64, idempotencyKey, lastValidBlockHeight: 22, orderMarket: 'BTC',
    ...(preflighted ? { skipBroadcastPreflight: true as const } : {}) });
  rpc.mockResolvedValueOnce({ value: [null] }).mockResolvedValueOnce({ blockHeight: 22, absoluteSlot: 37 })
    .mockResolvedValueOnce(signature);
  await expect(reconcilePendingTradeAction({ owner, provider: 'phoenix', rpcUrl,
    signer: request(tx).requestSigner })).resolves.toBe('pending');
  expect(rpc).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'sendTransaction',
    idempotencyKey: expect.stringMatching(new RegExp(`^phoenix_${signature}_[0-9]+$`)),
    params: [signedTransactionBase64, { encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: preflighted }],
    timeoutMs: 2_500 }));
  expect(removePendingTradeAction).not.toHaveBeenCalled();
});

it('checks finalized block height and a sufficiently recent status before expiring an order', async () => {
  const tx = transaction(7n);
  tx.sign(main);
  readPending.mockResolvedValue({
    owner, provider: 'phoenix', kind: 'phoenix-order', amountBaseUnits: '0', lastValidBlockHeight: 22,
    expiresAtMs: 1, updatedAtMs: 0, version: 1, signature: base58.encode(tx.signature!),
    signedTransactionBase64: base64.encode(tx.serialize()), idempotencyKey,
  });
  rpc.mockResolvedValueOnce({ value: [null] })
    .mockResolvedValueOnce({ blockHeight: 23, absoluteSlot: 37 })
    .mockResolvedValueOnce({ context: { slot: 37 }, value: [null] });

  await expect(reconcilePendingTradeAction({ owner, provider: 'phoenix', rpcUrl,
    signer: request(tx).requestSigner })).resolves.toBe('expired');
  expect(rpc.mock.calls.map(([call]) => call.method)).toEqual([
    'getSignatureStatuses', 'getEpochInfo', 'getSignatureStatuses',
  ]);
  expect(removePendingTradeAction).toHaveBeenCalledWith(owner, 'phoenix');
});

it('keeps tracking a processed order without rebroadcasting it', async () => {
  const tx = transaction(7n);
  tx.sign(main);
  readPending.mockResolvedValue({
    owner, provider: 'phoenix', kind: 'phoenix-order', amountBaseUnits: '0',
    expiresAtMs: 1, updatedAtMs: 0, version: 1, signature: base58.encode(tx.signature!),
    signedTransactionBase64: base64.encode(tx.serialize()), idempotencyKey,
  });
  rpc.mockResolvedValueOnce({ value: [{ err: null, confirmationStatus: 'processed' }] });
  await expect(reconcilePendingTradeAction({ owner, provider: 'phoenix', rpcUrl,
    signer: request(tx).requestSigner })).resolves.toBe('pending');
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(removePendingTradeAction).not.toHaveBeenCalled();
});

it.each(['open', 'close'] as const)('uses the device delegate for a reviewed %s and keeps RPC authentication separate', async (action) => {
  const delegate = Keypair.fromSeed(new Uint8Array(32).fill(4));
  const unsigned = new Transaction({ feePayer: delegate.publicKey, recentBlockhash: gateway.publicKey.toBase58() })
    .add(SystemProgram.transfer({ fromPubkey: delegate.publicKey, toPubkey: destination, lamports: 1n }));
  const input = {
    ...request(unsigned),
    delegatedOrder: true as const,
    feePayerAddress: delegate.publicKey.toBase58(),
    skipBroadcastPreflight: true as const,
    waitForConfirmation: false,
    publicSigner: {
      publicKey: delegate.publicKey.toBytes(),
      signTransaction: jest.fn(async (tx: Transaction) => {
        tx.partialSign(delegate);
        return tx;
      }),
    },
    verifyTransaction: (tx: Transaction) => {
      expect(tx.serializeMessage()).toEqual(unsigned.serializeMessage());
    },
    tradeTiming: { action, provider: 'phoenix' as const, traceId: idempotencyKey, intentStartedAtMs: performance.now() },
  };
  rpc.mockResolvedValueOnce({ value: true }).mockResolvedValueOnce({ value: { err: null } });
  rpc.mockImplementationOnce(async ({ params, signer }) => {
    expect(signer).toBe(input.requestSigner);
    const [signature, bytes] = input.onSigned.mock.calls[0] ?? [];
    expect(params).toEqual([bytes, expect.anything()]);
    const signed = Transaction.from(base64.decode(bytes!));
    expect(signed.feePayer?.equals(delegate.publicKey)).toBe(true);
    expect(signed.signatures).toHaveLength(1);
    return signature;
  });

  await expect(signAndSubmitPhoenixTransaction(input)).resolves.toMatchObject({ status: 'submitted' });
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(input.requestSigner.sign).not.toHaveBeenCalled();
});
