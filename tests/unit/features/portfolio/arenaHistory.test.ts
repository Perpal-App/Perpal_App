import { mergeActivity } from '@/features/portfolio/components/activityItems';
import type { ArenaReceipt } from '@/integrations/perps-arena/history';
import type { InAppNotification } from '@/storage/inAppNotifications';
import { privateIdentifier } from '@/storage/privateIdentifier';

jest.mock('react-native-mmkv', () => ({
  createMMKV: jest.requireActual('react-native-mmkv/lib/createMMKV/createMockMMKV').createMockMMKV,
}));

const stake: ArenaReceipt = {
  round: 'round', createdAtMs: 10, event: 'stake', signature: 'stake-test',
  stake: '1123456', amount: '1123456',
};
const result: ArenaReceipt = {
  ...stake, createdAtMs: 20, event: 'win', signature: 'settled-test', amount: '2246912',
};
const note: InAppNotification = {
  id: 'test', correlationKeys: ['wallet-operation:' + privateIdentifier('wallet-operation', 'arena.devnet.round')],
  title: 'You won', kind: 'arena', status: 'settled', outcome: 'success', message: 'Prize includes your stake.',
  amount: '2.246912 USDC', createdAtMs: 22, readAtMs: null, version: 2,
};

it('shows two signed movements once, including when the receipt supersedes a device update', () => {
  const rows = mergeActivity(null, [note], [], null, [stake, result, result]);
  expect(rows.map(item => [item.kind, item.title, item.value])).toEqual([
    ['arena', 'Arena win', '+2.246912 test USDC'],
    ['arena', 'Bet placed', '-1.123456 test USDC'],
  ]);
  expect(rows.map(item => item.facts.at(-1)?.network)).toEqual(['devnet', 'devnet']);
  expect(rows.map(item => item.facts.find(f => f.label === 'Transaction')?.copy))
    .toEqual([result.signature, stake.signature]);
});

it('a loss pays zero, and a tie or void returns only the stake', () => {
  const loss = { ...result, event: 'loss' as const, amount: '0' };
  expect(mergeActivity(null, [note], [], null, [stake, loss]).map(r => r.value))
    .toEqual(['0 test USDC', '-1.123456 test USDC']);
  for (const event of ['tie', 'void'] as const) {
    const refund = { ...result, event, amount: stake.amount };
    expect(mergeActivity(null, [note], [], null, [refund])[0]).toMatchObject({
      title: 'Arena refund', value: '+1.123456 test USDC',
    });
  }
});

it('only shows on-chain bets and results, keeping ordinary deposits and excluding interim notices', () => {
  const old = { ...note, kind: 'funding' as const, title: 'Arena settled · Devnet',
    message: 'Received 2 USDC on a 1 USDC stake.' };
  const deposit = { ...old, id: 'deposit', title: 'Wallet deposit', correlationKeys: [], message: 'Deposit' };
  const rows = mergeActivity(null, [old, deposit], [], null, [{ ...result, round: 'different' }]);
  expect(rows.map(r => r.kind).sort()).toEqual(['arena', 'funding']);
  expect(mergeActivity(null, [old], [], null, null)).toEqual([]);
  expect(mergeActivity(null, [note], [], null, [stake])).toHaveLength(1);
  expect(mergeActivity(null, [note, old], [], null, [{ ...stake, event: 'failed' }])).toEqual([]);
  const playing = { ...note, title: 'Match in progress', status: 'info' as const };
  expect(mergeActivity(null, [playing], [], null, [stake])).toHaveLength(1);
  expect(mergeActivity(null, [playing], [], null, [])).toEqual([]);
});
