import { transact, type AuthorizationResult } from '@solana-mobile/mobile-wallet-adapter-protocol';
import { base58, base64, base64urlnopad } from '@scure/base';

import { signMobileWalletTransaction } from '@/integrations/mwa/mobileWallet.android';
import type { MobileWalletGrant } from '@/integrations/mwa/mobileWalletGrant';

jest.mock('react-native/Libraries/TurboModule/TurboModuleRegistry', () => {
  const registry = jest.requireActual('react-native/Libraries/TurboModule/TurboModuleRegistry');
  return {
    ...registry,
    get: (name: string) => name === 'SolanaMobileWalletAdapter'
      ? { endSession: async () => true } : registry.get(name),
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('@/config/appConfig', () => ({
  readAppConfig: () => ({ ok: true, value: { mobileWalletOrigin: 'https://perpal.example' } }),
}));
jest.mock('@solana-mobile/mobile-wallet-adapter-protocol', () => ({
  transact: jest.fn(),
  SolanaMobileWalletAdapterProtocolErrorCode: { ERROR_AUTHORIZATION_FAILED: -1, ERROR_NOT_SIGNED: -3 },
  SolanaMobileWalletAdapterErrorCode: { ERROR_ASSOCIATION_CANCELLED: 'ERROR_ASSOCIATION_CANCELLED' },
}));

const publicKey = new Uint8Array(32).fill(251);
const transaction = Uint8Array.of(1, 2, 3);
const signed = Uint8Array.of(4, 5, 6);
const grant: MobileWalletGrant = {
  address: base58.encode(publicKey),
  token: 'saved-authorization',
  signInOrigin: 'https://perpal.example',
  walletUri: 'https://wallet.example/mobile',
};
const authorization: AuthorizationResult = {
  accounts: [{ address: base64urlnopad.encode(publicKey) }],
  auth_token: 'new-authorization',
  wallet_uri_base: '',
};
const wallet = {
  authorize: jest.fn(),
  cloneAuthorization: jest.fn(),
  deauthorize: jest.fn(),
  getCapabilities: jest.fn(),
  reauthorize: jest.fn(),
  signAndSendTransactions: jest.fn(),
  signMessages: jest.fn(),
  signTransactions: jest.fn(),
};
const save = jest.fn<Promise<void>, [MobileWalletGrant]>();
const rejected = (code: number) => Object.assign(new Error('Wallet rejected the request.'), { code });

beforeEach(() => {
  jest.resetAllMocks();
  save.mockResolvedValue(undefined);
  jest.mocked(transact).mockImplementation(async (callback) => callback(wallet));
  wallet.authorize.mockResolvedValue(authorization);
  wallet.signTransactions.mockResolvedValue({ signed_payloads: [base64urlnopad.encode(signed)] });
});

it('reuses the wallet authorization silently and requests exactly one transaction signature', async () => {
  await expect(signMobileWalletTransaction(grant, transaction, save)).resolves.toEqual(signed);
  expect(transact).toHaveBeenCalledWith(expect.any(Function), { baseUri: grant.walletUri });
  expect(wallet.authorize).toHaveBeenCalledTimes(1);
  expect(wallet.authorize.mock.calls[0]?.[0]).toEqual({
    chain: 'solana:mainnet', identity: expect.any(Object), auth_token: grant.token,
  });
  expect(save).toHaveBeenCalledWith({ ...grant, token: authorization.auth_token });
  expect(wallet.signTransactions).toHaveBeenCalledTimes(1);
});

it('renews an expired token in the same wallet handoff without another sign-in message', async () => {
  wallet.authorize.mockRejectedValueOnce(rejected(-1));
  await expect(signMobileWalletTransaction(grant, transaction, save)).resolves.toEqual(signed);
  expect(transact).toHaveBeenCalledTimes(1);
  expect(wallet.authorize).toHaveBeenCalledTimes(2);
  expect(wallet.authorize.mock.calls[1]?.[0]).toEqual({
    addresses: [base64.encode(publicKey)], chain: 'solana:mainnet', identity: expect.any(Object),
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ ...grant, token: authorization.auth_token });
  expect(wallet.signMessages).not.toHaveBeenCalled();
  expect(wallet.signTransactions).toHaveBeenCalledTimes(1);
});

it('does not renew access when the wallet user cancels authorization', async () => {
  wallet.authorize.mockRejectedValueOnce(rejected(-3));
  await expect(signMobileWalletTransaction(grant, transaction, save)).rejects.toThrow('Signing cancelled.');
  expect(wallet.authorize).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(wallet.signTransactions).not.toHaveBeenCalled();
});

it('stays on the signed-in account when the wallet returns another account', async () => {
  wallet.authorize.mockResolvedValueOnce({
    ...authorization, accounts: [{ address: base64.encode(new Uint8Array(32).fill(1)) }],
  });
  await expect(signMobileWalletTransaction(grant, transaction, save)).rejects.toThrow('Select the connected account.');
  expect(save).toHaveBeenCalledWith({ ...grant, token: null });
  expect(wallet.signTransactions).not.toHaveBeenCalled();
});

it.each([
  [-3, 'Signing cancelled.', 'new-authorization'],
  [-1, 'Wallet access expired. Retry.', null],
])('never retries a transaction request when signing returns %s', async (code, message, token) => {
  wallet.signTransactions.mockRejectedValueOnce(rejected(code));
  await expect(signMobileWalletTransaction(grant, transaction, save)).rejects.toThrow(message);
  expect(wallet.signTransactions).toHaveBeenCalledTimes(1);
  expect(wallet.authorize).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenLastCalledWith({ ...grant, token });
});

it('keeps the saved authorization scoped when Android chooses the wallet', async () => {
  wallet.authorize.mockRejectedValueOnce(Object.assign(new Error('Renew access.'), { code: 'ERROR_WALLET_AUTH_REQUIRED' }));
  await expect(signMobileWalletTransaction(grant, transaction, save)).resolves.toEqual(signed);
  expect(wallet.authorize.mock.calls[1]?.[0]).not.toHaveProperty('auth_token');
  expect(save).toHaveBeenCalledWith({ address: grant.address, signInOrigin: grant.signInOrigin, token: authorization.auth_token });
  expect(transact).toHaveBeenCalledTimes(1);
});

it('rejects an expired review before initiating a wallet handoff', async () => {
  await expect(signMobileWalletTransaction(grant, transaction, save, { expiresAtMs: Date.now() - 1 }))
    .rejects.toMatchObject({ code: 'wallet_approval_expired' });
  expect(transact).not.toHaveBeenCalled();
});

it('rejects a signature that arrives after the reviewed transaction expires', async () => {
  let time = 1000;
  const now = jest.spyOn(Date, 'now').mockImplementation(() => time);
  wallet.signTransactions.mockImplementationOnce(async () => {
    time = 2000;
    return { signed_payloads: [base64urlnopad.encode(signed)] };
  });
  try {
    await expect(signMobileWalletTransaction(grant, transaction, save, { expiresAtMs: 2000 }))
      .rejects.toMatchObject({ code: 'wallet_approval_expired' });
    expect(transact).toHaveBeenCalledWith(expect.any(Function), { baseUri: grant.walletUri, approvalExpiresAtMs: 2000 });
    expect(wallet.signTransactions).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
  }
});

it('stops before signing if the caller cancels while authorization is pending', async () => {
  const abort = new AbortController();
  wallet.authorize.mockImplementationOnce(async () => {
    abort.abort();
    return authorization;
  });
  await expect(signMobileWalletTransaction(grant, transaction, save, { signal: abort.signal }))
    .rejects.toMatchObject({ code: 'wallet_cancelled' });
  expect(wallet.signTransactions).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
