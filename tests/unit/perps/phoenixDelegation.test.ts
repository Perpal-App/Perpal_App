/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { Keypair, SystemInstruction, SystemProgram, type TransactionInstruction } from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';
import { signedSolanaRpcBatch } from '@/integrations/api/signedSolanaRpc';
import { applyPhoenixDelegation, reviewPhoenixDelegation } from '@/integrations/perps/phoenix/phoenixDelegation';
import { submitPhoenixCommand } from '@/integrations/perps/phoenix/phoenixOrderLifecycle';
import {
  assertPhoenixPositionAuthority, decodePhoenixCrossTrader, readPhoenixCrossTrader, supportsPhoenixOneTap,
} from '@/integrations/perps/phoenix/phoenixPositionAuthority';
import { verifiedPhoenixClient } from '@/integrations/perps/phoenix/phoenixTransactions';

jest.mock('@ellipsis-labs/rise', () => ({
  TraderPreferenceToggleTarget: { PositionAuthoritySwap: 1 },
  buildDelegateTrader: jest.fn(async ({ traderWallet, newPositionAuthority, phoenixAddresses }) => ({
    programAddress: phoenixAddresses.phoenixProgramAddress,
    data: [1],
    accounts: [{ address: traderWallet, role: 2 }, { address: newPositionAuthority, role: 0 }],
  })),
  buildUpdateTraderPreferenceBits: jest.fn(async ({ traderWallet, toggles, phoenixAddresses }) => {
    expect(toggles).toEqual([{ target: 1, set: false }]);
    return {
      programAddress: phoenixAddresses.phoenixProgramAddress,
      data: [2],
      accounts: [{ address: traderWallet, role: 2 }],
    };
  }),
}));
jest.mock('@/config/appConfig', () => ({ readAppConfig: jest.fn() }));
jest.mock('@/integrations/api/signedSolanaRpc', () => ({ signedSolanaRpcBatch: jest.fn() }));
jest.mock('@/integrations/observability/clientTelemetry', () => ({ recordClientTelemetry: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixOrderLifecycle', () => ({ submitPhoenixCommand: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixPositionAuthority', () => ({
  ...jest.requireActual('@/integrations/perps/phoenix/phoenixPositionAuthority'),
  readPhoenixCrossTrader: jest.fn(),
  decodePhoenixCrossTrader: jest.fn(),
}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({ phoenixClient: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixTransactions', () => ({
  ...jest.requireActual('@/integrations/perps/phoenix/phoenixTransactions'),
  verifiedPhoenixClient: jest.fn(),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'test-delegation-id' }));

const address = (value: number) => Keypair.fromSeed(new Uint8Array(32).fill(value)).publicKey.toBase58();
const account = address(1);
const delegate = address(2);
const program = address(3);
const rpc = {
  account, delegate, apiOrigin: 'https://phoenix.example.test', rpcUrl: 'https://rpc.example.test',
  signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
};
const localSigner = { publicKey: Keypair.fromSeed(new Uint8Array(32).fill(2)).publicKey.toBytes(), sign: jest.fn() };
const walletSigner = jest.fn().mockResolvedValue({ publicKey: new Uint8Array(32), signTransaction: jest.fn() });
const submit = jest.mocked(submitPhoenixCommand);
const readTrader = jest.mocked(readPhoenixCrossTrader);
const decodeTrader = jest.mocked(decodePhoenixCrossTrader);
const batch = jest.mocked(signedSolanaRpcBatch);

function replies(balance = 0, rent = 890_880) {
  return [
    { ok: true, value: { value: { owner: program, data: ['AA==', 'base64'] } } },
    { ok: true, value: { value: balance } },
    { ok: true, value: rent },
  ] as const;
}

function trader(positionAuthority: string, collateral = 1n) {
  return { positionAuthority, disablePositionAuthoritySwap: positionAuthority === delegate,
    state: { quoteLotCollateral: collateral } } as Awaited<ReturnType<typeof readPhoenixCrossTrader>>;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(readAppConfig).mockReturnValue({ ok: true } as ReturnType<typeof readAppConfig>);
  jest.mocked(verifiedPhoenixClient).mockResolvedValue({
    client: { pda: {
      getProgramAddress: () => program,
      getTraderAddress: async () => address(6),
      getLogAuthorityAddress: async () => address(4),
      getGlobalConfigurationAddress: async () => address(5),
    } },
  } as unknown as Awaited<ReturnType<typeof verifiedPhoenixClient>>);
  batch.mockResolvedValue(replies());
});

it('permits funded cross orders with the same rule for open and close', () => {
  const cross = { isolated: null, takeProfit: null, stopLoss: null };
  expect(supportsPhoenixOneTap(cross)).toBe(true);
  expect(supportsPhoenixOneTap({
    ...cross, isolated: { subaccountIndex: 1, needsRegistration: true, transferBaseUnits: 0n, rentLamports: 0n },
  })).toBe(false);
  expect(supportsPhoenixOneTap({
    ...cross, walletFunding: { owner: account, amountBaseUnits: 1n, walletUsdcBaseUnits: 1n, rentLamports: 0n },
  })).toBe(false);
});

it('enables the cross authority with one wallet signature, a reviewed reserve, and delegated swaps disabled', async () => {
  decodeTrader.mockReturnValue(trader(account));
  const review = await reviewPhoenixDelegation({ ...rpc, enable: true });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0]?.[0].requests.map(({ method }) => method)).toEqual([
    'getAccountInfo', 'getBalance', 'getMinimumBalanceForRentExemption',
  ]);
  submit.mockImplementationOnce(async (input, build, _key, _trace, _expiry, _fee, _order, recheck) => {
    const { instructions } = await build(false);
    expect(input.delegation).toBe('enable');
    expect(input.refundSigner).toBeUndefined();
    const [preference, grant, funding] = instructions;
    expect(preference?.programId.toBase58()).toBe(program);
    expect(grant?.keys.at(-1)?.pubkey.toBase58()).toBe(delegate);
    expect(grant?.keys.filter((meta) => meta.isSigner).map((meta) => meta.pubkey.toBase58())).toEqual([account]);
    const transfer = SystemInstruction.decodeTransfer(funding as TransactionInstruction);
    expect(transfer.toPubkey.toBase58()).toBe(delegate);
    expect(transfer.lamports).toBe(review.transfer);
    await recheck?.();
    await input.publicSigner();
    readTrader.mockResolvedValue(trader(delegate));
    return { status: 'confirmed', signature: 'enable' };
  });
  await applyPhoenixDelegation({ ...rpc, review, walletSigner, localSigner });
  expect(batch).toHaveBeenCalledTimes(3);
  expect(walletSigner).toHaveBeenCalledTimes(1);
});

it('revokes to the Phantom owner and refunds the reviewed reserve in the same transaction', async () => {
  decodeTrader.mockReturnValue(trader(delegate));
  batch.mockResolvedValue(replies(900_000).slice(0, 2));
  const review = await reviewPhoenixDelegation({ ...rpc, enable: false });
  expect(batch.mock.calls[0]?.[0].requests.map(({ method }) => method)).toEqual(['getAccountInfo', 'getBalance']);
  submit.mockImplementationOnce(async (input, build) => {
    expect(input.delegation).toBe('revoke');
    expect(input.refundSigner).toBe(localSigner);
    const { instructions } = await build(false);
    expect(instructions).toHaveLength(2);
    expect(instructions[0]?.keys.at(-1)?.pubkey.toBase58()).toBe(account);
    expect(instructions[1]?.programId.equals(SystemProgram.programId)).toBe(true);
    const refund = SystemInstruction.decodeTransfer(instructions[1] as TransactionInstruction);
    expect(refund.fromPubkey.toBase58()).toBe(delegate);
    expect(refund.toPubkey.toBase58()).toBe(account);
    expect(refund.lamports).toBe(900_000n);
    await input.publicSigner();
    readTrader.mockResolvedValue(trader(account));
    return { status: 'confirmed', signature: 'revoke' };
  });
  await applyPhoenixDelegation({ ...rpc, review, walletSigner, localSigner });
  expect(walletSigner).toHaveBeenCalledWith(delegate);
});

it('rejects an unfunded account and preserves a third-party delegate', async () => {
  decodeTrader.mockReturnValueOnce(trader(account, 0n)).mockReturnValueOnce(trader(address(7)));
  await expect(reviewPhoenixDelegation({ ...rpc, enable: true })).rejects.toThrow('Fund your trading account.');
  await expect(reviewPhoenixDelegation({ ...rpc, enable: true })).rejects.toThrow('A different trading key is active.');
  expect(submit).not.toHaveBeenCalled();
});

it('stops preparation before signing if the delegate balance changed after review', async () => {
  decodeTrader.mockReturnValue(trader(account));
  const review = await reviewPhoenixDelegation({ ...rpc, enable: true });
  batch.mockResolvedValue(replies(10));
  submit.mockImplementationOnce(async (_input, build) => {
    await build(false);
    throw new Error('An outdated review must fail before signing.');
  });
  await expect(applyPhoenixDelegation({ ...rpc, review, walletSigner, localSigner }))
    .rejects.toThrow('Trading access changed. Review again.');
  expect(walletSigner).not.toHaveBeenCalled();
});

it('rejects an incomplete batch instead of treating missing rent as zero', async () => {
  batch.mockResolvedValue(replies().slice(0, 2));
  await expect(reviewPhoenixDelegation({ ...rpc, enable: true })).rejects.toThrow('Trading account check unavailable.');
  expect(submit).not.toHaveBeenCalled();
});

it('refuses to prepare another delegated order after revoke', () => {
  expect(() => assertPhoenixPositionAuthority(trader(delegate), delegate)).not.toThrow();
  expect(() => assertPhoenixPositionAuthority(trader(account), delegate)).toThrow('One-tap access changed.');
});
