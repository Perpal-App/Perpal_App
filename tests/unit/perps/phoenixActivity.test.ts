import { get } from '@ellipsis-labs/rise';

import { fetchPhoenixActivity } from '@/integrations/perps/phoenix/phoenixActivity';

const mockLegacyHistory = jest.fn();

jest.mock('@ellipsis-labs/rise', () => ({
  get: jest.fn(),
  PhoenixHttpError: class extends Error {},
  TradeHistoryV2ResponseSchema: {},
}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({
  phoenixClient: () => ({
    api: {
      trades: () => ({ getTraderTradesHistory: mockLegacyHistory }),
      orders: () => ({
        getTraderOrderHistory: async () => { throw new Error('Orders unavailable'); },
      }),
      collateral: () => ({
        getTraderCollateralHistory: async () => ({ data: [], hasMore: false }),
      }),
    },
  }),
}));
jest.mock('@/integrations/perps/phoenix/phoenixMarketData', () => ({
  fetchPhoenixMarketCatalog: async () => ({
    configs: new Map([['SOL', { symbol: 'SOL', baseLotsDecimals: 2 }]]),
  }),
  phoenixFormatLots: jest.fn(() => '0.03'),
}));

it('loads an isolated fill from wallet history when order history is unavailable', async () => {
  const origin = 'https://example.test';
  const signal = new AbortController().signal;
  jest.mocked(get).mockResolvedValue({
    data: [{
      marketSymbol: 'SOL-PERP', subaccountIndex: 2, baseLotsDelta: '-3', baseLotsBefore: '3', baseLotsAfter: '0',
      timestamp: 1_700_000_000, fillId: 'fill-1', orderSequenceNumber: 5, tradeType: 'market',
      fees: '0.001', realizedPnl: '0.02', price: '100',
    }],
    hasMore: false,
  });

  const activity = await fetchPhoenixActivity(origin, 'wallet', signal, 'backfill');

  expect(get).toHaveBeenCalledWith(expect.anything(), '/v1/users/wallet/trades_v2', expect.anything(), {
    params: { trader_pda_index: 0, limit: 100 }, signal,
  });
  expect(activity).toMatchObject({
    incomplete: true,
    tradesComplete: true,
    trades: [{ historyId: 'fill-1', symbol: 'SOL', side: 'close_long', amount: '0.03', pnl: '0.02' }],
  });
});

it('falls back to Phoenix authority history when the wallet history read fails', async () => {
  jest.mocked(get).mockRejectedValueOnce(new SyntaxError('Invalid history response'));
  mockLegacyHistory.mockResolvedValueOnce({ data: [], hasMore: false });

  const activity = await fetchPhoenixActivity('https://example.test', 'wallet');

  expect(mockLegacyHistory).toHaveBeenCalledWith('wallet', { pdaIndex: 0, limit: 25 });
  expect(activity.tradesComplete).toBe(true);
});
