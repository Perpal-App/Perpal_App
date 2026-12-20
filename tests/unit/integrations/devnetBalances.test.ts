/** @jest-environment node */
import { Keypair, PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { fetchDevnetBalances } from '@/integrations/perps-arena/devnetBalances';
import { devRpc } from '@/integrations/perps-arena/devnetRpc';
import { ata, profile } from '@/integrations/perps-arena/instructions';

jest.mock('@/integrations/perps-arena/devnetRpc', () => ({ devRpc: jest.fn() }));
const rpc = jest.mocked(devRpc);
const owner = Keypair.generate().publicKey;
const wallet = { executable: false, lamports: 123_456_789 };
const read = (signal = new AbortController().signal) => fetchDevnetBalances(owner.toBase58(), signal);
beforeEach(() => rpc.mockReset());

function token(holder = owner, mint = new PublicKey(profile.usdc)) {
  const data = Buffer.alloc(165);
  data.set(mint.toBytes(), 0);
  data.set(holder.toBytes(), 32);
  data.writeBigUInt64LE(9_007_199_254_740_993n, 64);
  data[108] = 1;
  return { executable: false, owner: profile.protocol.token, data: [data.toString('base64'), 'base64'] };
}

it('reads only SOL and the Arena USDC account in one confirmed snapshot with exact amounts', async () => {
  rpc.mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce({ value: [wallet, token()] });
  const { signal } = new AbortController();
  await expect(read(signal)).resolves.toEqual({
    sol: { baseUnits: 123_456_789n, decimals: 9 },
    usdc: { baseUnits: 9_007_199_254_740_993n, decimals: 6 },
  });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledWith('getGenesisHash', [], signal);
  expect(rpc).toHaveBeenCalledWith('getMultipleAccounts', [
    [owner.toBase58(), ata(owner).toBase58()], { commitment: 'confirmed', encoding: 'base64' },
  ], signal);
});

it('returns zeros for absent accounts and still shows SOL without a USDC account', async () => {
  rpc.mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce({ value: [null, null] })
    .mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce({ value: [wallet, null] });
  await expect(read()).resolves.toMatchObject({ sol: { baseUnits: 0n }, usdc: { baseUnits: 0n } });
  await expect(read()).resolves.toMatchObject({ sol: { baseUnits: 123_456_789n }, usdc: { baseUnits: 0n } });
});

it('never sends the wallet to another cluster or after cancellation', async () => {
  rpc.mockResolvedValueOnce('wrong-cluster').mockResolvedValueOnce(profile.genesis);
  await expect(read()).rejects.toThrow();
  const controller = new AbortController();
  const pending = read(controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(rpc.mock.calls.map(([method]) => method)).toEqual(['getGenesisHash', 'getGenesisHash']);
});

it('rejects partial snapshots, unsafe amounts, and mismatched token accounts', async () => {
  const other = Keypair.generate().publicKey;
  for (const value of [
    [wallet], [{ ...wallet, lamports: Number.MAX_SAFE_INTEGER + 1 }, null],
    [wallet, token(other)], [wallet, token(owner, other)],
    [wallet, { ...token(), owner: 'wrong-program' }],
  ]) {
    rpc.mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce({ value });
    await expect(read()).rejects.toThrow();
  }
});

it('keeps a timeout distinct from an empty wallet and allows a fresh read', async () => {
  rpc.mockResolvedValueOnce(profile.genesis).mockRejectedValueOnce(new Error('Timeout'))
    .mockResolvedValueOnce(profile.genesis).mockResolvedValueOnce({ value: [wallet, token()] });
  await expect(read()).rejects.toThrow('Timeout');
  await expect(read()).resolves.toMatchObject({ sol: { baseUnits: 123_456_789n } });
});
