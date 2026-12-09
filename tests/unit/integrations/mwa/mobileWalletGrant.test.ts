import { parseWalletGrant } from '@/integrations/mwa/mobileWalletGrant';

jest.mock('@/config/appConfig', () => ({
  readAppConfig: () => ({ ok: true, value: { api: { origin: 'https://perpal.example' } } }),
}));

const previousGrant = { address: 'So11111111111111111111111111111111111111112', token: 'test-grant' };

it('requires an existing mobile wallet to sign in again after an unsigned grant', () => {
  expect(() => parseWalletGrant(previousGrant)).toThrow('Reconnect your wallet.');
  expect(() => parseWalletGrant({ ...previousGrant, signInOrigin: 'https://other.example' }))
    .toThrow('Reconnect your wallet.');
  const verifiedGrant = { ...previousGrant, signInOrigin: 'https://perpal.example' };
  expect(parseWalletGrant(verifiedGrant)).toEqual(verifiedGrant);
});
