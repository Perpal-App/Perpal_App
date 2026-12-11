/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import { matchesPhoenixFill, watchPhoenixOrder } from '@/integrations/perps/phoenix/phoenixOrderTracking';
import { publishInAppNotification } from '@/storage/inAppNotifications';

jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true,
  default: { currentState: 'active', addEventListener: () => ({ remove: jest.fn() }) },
}));
jest.mock('@/integrations/solana/transactionConfirmation', () => ({ confirmSignature: jest.fn() }));
jest.mock('@/integrations/observability/tradeTiming', () => ({ logTradeTiming: jest.fn() }));
jest.mock('@/integrations/perps/tradeActionRecovery', () => ({ reconcilePendingTradeAction: jest.fn() }));
jest.mock('@/integrations/perps/tradeActionStorage', () => ({ readPendingTradeAction: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixTransactions', () => ({}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({ phoenixClient: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixPortfolioStore', () => ({
  refreshPhoenixPortfolioSnapshot: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/storage/inAppNotifications', () => ({
  captureInAppNotificationScope: () => 'test-scope',
  publishInAppNotification: jest.fn(),
}));

const order = { clientOrderId: 'order-1', signature: 'order-signature', symbol: 'SOL' };

it('uses the order signature and market as the fill identity', () => {
  expect(matchesPhoenixFill(order, { signature: 'someone-else', symbol: 'SOL' })).toBe(false);
  expect(matchesPhoenixFill(order, { signature: order.signature, symbol: 'BTC' })).toBe(false);
  expect(matchesPhoenixFill(order, { signature: order.signature, symbol: 'SOL' })).toBe(true);
});

it('publishes a live fill only once the corresponding transaction is confirmed', async () => {
  jest.useFakeTimers();
  try {
    let confirm: ((status: 'confirmed') => void) | undefined;
    jest.mocked(confirmSignature).mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }));
    const client = {
      streams: {
        async *fills() {
          yield { fill: { transactionSignature: 'someone-else', marketSymbol: 'SOL' } };
          yield { fill: { transactionSignature: order.signature, marketSymbol: 'SOL' } };
        },
      },
      api: { trades: () => ({ getTraderTradesHistory: async () => ({ data: [] }) }) },
    };
    jest.mocked(phoenixClient).mockReturnValue(client as unknown as ReturnType<typeof phoenixClient>);
    watchPhoenixOrder({
      ...order, account: 'owner', apiOrigin: 'https://phoenix.example', rpcUrl: 'https://rpc.example',
      signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(publishInAppNotification).not.toHaveBeenCalled();
    confirm?.('confirmed');
    await jest.advanceTimersByTimeAsync(0);
    expect(publishInAppNotification).toHaveBeenCalledTimes(1);
    expect(publishInAppNotification).toHaveBeenCalledWith(expect.objectContaining({
      status: 'confirmed', title: 'SOL fill confirmed',
      correlations: expect.arrayContaining([{ namespace: 'solana-transaction', value: order.signature }]),
    }));
  } finally {
    jest.useRealTimers();
  }
});
