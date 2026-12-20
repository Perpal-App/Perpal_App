import { base58 } from '@scure/base';

import { notifyArena } from '@/features/perps-arena/hooks/arenaActivity';
import { matchesArenaReceipt } from '@/features/perps-arena/notifications';
import type { ArenaReceipt } from '@/integrations/perps-arena/history';
import type { ArenaLobby } from '@/integrations/perps-arena/protocol';
import { transactionUrl } from '@/integrations/solana/transactionExplorer';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { findWalletTransaction } from '@/integrations/solana/findWalletTransaction';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  captureInAppNotificationScope, publishInAppNotification, readInAppNotifications,
  readVisibleNotifications, setInAppNotificationScope,
} from '@/storage/inAppNotifications';
import { rememberedTransaction, transactionKey } from '@/storage/transactionReferences';

jest.mock('react-native-mmkv', () => ({
  createMMKV: jest.requireActual('react-native-mmkv/lib/createMMKV/createMockMMKV').createMockMMKV,
}));
jest.mock('@/integrations/observability/clientTelemetry', () => ({ recordClientTelemetry: jest.fn() }));
jest.mock('@/storage/appToast', () => ({ showAppToast: jest.fn(), TOAST_MESSAGE_LIMIT: 30 }));
jest.mock('@/integrations/api/signedSolanaRpc', () => ({ signedSolanaRpc: jest.fn() }));

const signature = base58.encode(new Uint8Array(64).fill(27));
const receipt: ArenaReceipt = {
  round: 'match', createdAtMs: 10, event: 'stake', signature, amount: '1000000', stake: '1000000',
};

function send(phase: string, outcome: string | null = null) {
  const lobby = {
    network: 'devnet',
    seat: {
      phase: 'game', id: 'match', stake: '1', game: { result: outcome ? { outcome } : null },
      funding: { phase, payout: phase === 'paid' ? (outcome === 'win' ? '2000000' : '1000000') : null },
    },
  } as unknown as ArenaLobby;
  notifyArena(lobby, captureInAppNotificationScope());
}

afterEach(() => setInAppNotificationScope(null));

it.each(['win', 'loss', 'tie', 'void'] as const)('the bell shows the locked bet and the %s only', outcome => {
  const scope = { network: 'mainnet' as const, ownerAddress: 'owner-' + outcome };
  setInAppNotificationScope(scope);
  send('broadcast');
  expect(readVisibleNotifications()).toHaveLength(0);
  send('playing');
  send('playing');
  send('settling', outcome);
  expect(readVisibleNotifications().map(row => row.title)).toEqual(['Bet placed']);
  expect(readInAppNotifications().some(row => row.status === 'info')).toBe(true);
  send('paid', outcome);
  send('paid', outcome);
  setInAppNotificationScope(null);
  setInAppNotificationScope(scope);
  const entries = readVisibleNotifications();
  expect(entries.map(row => row.title)).toEqual([
    outcome === 'win' ? 'You won' : outcome === 'loss' ? 'You lost' : 'Stake refunded', 'Bet placed',
  ]);
  expect(matchesArenaReceipt(entries[1]!, receipt)).toBe(true);
  expect(matchesArenaReceipt(entries[0]!, receipt)).toBe(false);
  const settlement = { ...receipt, event: outcome };
  expect(matchesArenaReceipt(entries[0]!, settlement)).toBe(true);
  expect(matchesArenaReceipt(entries[1]!, settlement)).toBe(false);
  expect(matchesArenaReceipt(entries[0]!, { ...settlement, round: 'other' })).toBe(false);
});

it('uses the right cluster on Solscan and rejects invalid identifiers', () => {
  const main = transactionUrl(signature, 'mainnet');
  expect(main === 'https://solscan.io/tx/' + signature).toBe(true);
  expect(transactionUrl(signature, 'devnet') === main + '?cluster=devnet').toBe(true);
  for (const invalid of ['order-1', '1'.repeat(64), signature + '?cluster=devnet', '2'.repeat(90)]) {
    expect(transactionUrl(invalid, 'mainnet')).toBeNull();
  }
});

it('keeps transaction hashes out of persisted notifications and recovers only an exact match', async () => {
  setInAppNotificationScope({ network: 'mainnet', ownerAddress: 'wallet' });
  publishInAppNotification({
    scopeToken: captureInAppNotificationScope(), kind: 'withdrawal', status: 'confirmed', outcome: 'success',
    correlations: [{ namespace: 'solana-transaction', value: signature }],
    title: 'Sent', message: 'Sent.',
  });
  const entry = readVisibleNotifications()[0]!;
  expect(JSON.stringify(entry).includes(signature)).toBe(false);
  expect(rememberedTransaction(entry.correlationKeys) === signature).toBe(true);
  setInAppNotificationScope(null);
  expect(rememberedTransaction(entry.correlationKeys)).toBeNull();
  const rpc = jest.mocked(signedSolanaRpc);
  rpc.mockResolvedValue([{ signature: base58.encode(new Uint8Array(64).fill(55)) }, { signature }]);
  const find = (keys: readonly string[]) => findWalletTransaction(keys, [{ address: 'wallet' }], 'rpc',
    {} as GatewayRequestSigner, new AbortController().signal);
  const found = await find(entry.correlationKeys);
  expect(typeof found === 'object' && 'hash' in found && found.hash === signature).toBe(true);
  expect(await find([transactionKey('unrelated')])).toBe('unavailable');
  rpc.mockResolvedValueOnce(Array.from({ length: 40 }, (_, i) => ({
    signature: base58.encode(new Uint8Array(64).fill(i + 60)),
  })));
  const next = await find(entry.correlationKeys);
  expect(typeof next === 'object' && 'older' in next && next.older.length === 1).toBe(true);
});
