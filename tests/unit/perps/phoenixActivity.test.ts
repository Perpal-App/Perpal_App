import { get, PhoenixHttpError } from '@ellipsis-labs/rise';

import { fetchPhoenixActivity } from '@/integrations/perps/phoenix/phoenixActivity';

jest.mock('@ellipsis-labs/rise', () => ({
  CollateralHistoryResponseSchema: {},
  FillsResponseSchema: {},
  get: jest.fn(),
  OrderHistoryResponseSchema: {},
  PhoenixHttpError: class extends Error {
    readonly status: number;
    readonly retryAfterSeconds: number | undefined;

    constructor(status: number, message: string, _code?: string, retryAfterSeconds?: number) {
      super(message);
      this.status = status;
      this.retryAfterSeconds = retryAfterSeconds;
    }
  },
  TradeHistoryV2ResponseSchema: {},
}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({
  phoenixClient: () => ({ api: {} }),
}));
jest.mock('@/integrations/perps/phoenix/phoenixMarketData', () => ({
  fetchPhoenixMarketCatalog: async () => ({
    configs: new Map([['SOL', { symbol: 'SOL', baseLotsDecimals: 2 }]]),
  }),
  phoenixFormatLots: jest.fn(() => '0.03'),
}));

beforeEach(() => {
  jest.mocked(get).mockReset().mockResolvedValue({ data: [], hasMore: false });
});

it('loads an isolated fill from wallet history when order history is unavailable', async () => {
  const origin = 'https://example.test';
  const signal = new AbortController().signal;
  jest.mocked(get).mockResolvedValueOnce({
    data: [{
      marketSymbol: 'SOL-PERP', subaccountIndex: 2, baseLotsDelta: '-3', baseLotsBefore: '3', baseLotsAfter: '0',
      timestamp: 1_700_000_000, fillId: 'fill-1', orderSequenceNumber: 5, tradeType: 'market',
      fees: '0.001', realizedPnl: '0.02', price: '100',
    }],
    hasMore: false,
  }).mockRejectedValueOnce(new Error('Orders unavailable'));

  const activity = await fetchPhoenixActivity(origin, 'wallet', signal, 'backfill');

  expect(get).toHaveBeenCalledWith(expect.anything(), '/v1/users/wallet/trades_v2', expect.anything(), {
    params: { trader_pda_index: 0, limit: 100 }, signal,
  });
  expect(jest.mocked(get).mock.calls.every(([, , , options]) => options?.signal === signal)).toBe(true);
  expect(activity).toMatchObject({
    incomplete: true,
    tradesComplete: true,
    trades: [{ historyId: 'fill-1', symbol: 'SOL', side: 'close_long', amount: '0.03', pnl: '0.02' }],
  });
});

it('falls back to Phoenix authority history when the wallet history read fails', async () => {
  jest.mocked(get).mockRejectedValueOnce(new SyntaxError('Invalid history response'));

  const activity = await fetchPhoenixActivity('https://example.test', 'wallet');

  expect(get).toHaveBeenCalledWith(expect.anything(), '/v1/trader/wallet/trades-history', expect.anything(), {
    params: { pdaIndex: 0, limit: 25 },
  });
  expect(activity.tradesComplete).toBe(true);
});

it('keeps the retry delay when Phoenix rate-limits part of the activity refresh', async () => {
  jest.mocked(get).mockRejectedValueOnce(new PhoenixHttpError(429, 'Rate limited', undefined, 15));

  const activity = await fetchPhoenixActivity('https://example.test', 'wallet');

  expect(activity).toMatchObject({ incomplete: true, retryAfterMs: 15_000, tradesComplete: false });
  expect(get).toHaveBeenCalledTimes(3);
});
