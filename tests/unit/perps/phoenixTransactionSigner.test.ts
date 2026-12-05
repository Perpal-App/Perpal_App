import { base58, base64 } from '@scure/base';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';

import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { signAndSubmitPhoenixTransaction } from '@/integrations/perps/phoenix/phoenixTransactionSigner';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readPendingTradeAction, removePendingTradeAction } from '@/integrations/perps/tradeActionStorage';

jest.mock('@/integrations/api/signedSolanaRpc', () => ({ signedSolanaRpc: jest.fn() }));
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
  rpc.mockImplementationOnce(async ({ params }) => {
    const [signature, bytes] = input.onSigned.mock.calls[0] ?? [];
    expect(params).toEqual([bytes, expect.anything()]);
    return signature;
  });
  rpc.mockResolvedValueOnce({ value: [{ err: null, confirmationStatus: 'confirmed' }] });
  await expect(signAndSubmitPhoenixTransaction(input)).resolves.toMatchObject({ status: 'confirmed' });
  expect(input.publicSigner.signTransaction).toHaveBeenCalledTimes(1);
  expect(input.requestSigner.sign).not.toHaveBeenCalled();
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

it('replays a pending main-wallet order with the saved signature and idempotency key', async () => {
  const tx = transaction(7n);
  tx.sign(main);
  const signature = base58.encode(tx.signature!);
  const signedTransactionBase64 = base64.encode(tx.serialize());
  readPending.mockResolvedValue({ owner, provider: 'phoenix', kind: 'phoenix-order',
    amountBaseUnits: '0', expiresAtMs: 1, updatedAtMs: 0, version: 1,
    signature, signedTransactionBase64, idempotencyKey });
  rpc.mockResolvedValueOnce({ value: [null] }).mockResolvedValueOnce({ value: true })
    .mockResolvedValueOnce(signature);
  await expect(reconcilePendingTradeAction({ owner, provider: 'phoenix', rpcUrl,
    signer: request(tx).requestSigner })).resolves.toBe('pending');
  expect(rpc).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'sendTransaction',
    idempotencyKey, params: [signedTransactionBase64, expect.anything()] }));
  expect(removePendingTradeAction).not.toHaveBeenCalled();
});
