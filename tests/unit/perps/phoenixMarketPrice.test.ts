import { formatPerpPrice } from '@/domain/money/amount';
import { phoenixClient } from '@/integrations/perps/phoenix/phoenixClient';
import {
  fetchPhoenixMarketConfig, selectCurrentPhoenixSnapshot, toPhoenixSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';

jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({ phoenixClient: jest.fn() }));

function snapshot(symbol: string, markPrice: number, timestamp: number) {
  return toPhoenixSnapshot(symbol, {
    timestamp: BigInt(timestamp),
    markPrice,
    oraclePrice: markPrice,
    prevDayMarkPrice: markPrice,
    currentFundingRate: 0,
    dayVolumeUsd: 0,
    openInterest: 0,
  });
}

describe('Shared Phoenix market price', () => {
  it('uses the WebSocket mark for pricing and display when REST is older', () => {
    const now = Date.now();
    const polled = snapshot('BTC', 46_133, now - 3_000);
    const streamed = snapshot('BTC', 46_136, now);

    const selected = selectCurrentPhoenixSnapshot('BTC', streamed, polled, now);
    expect(selected).toBe(streamed);
    expect(selected?.price.baseUnits).toBe(461_360_000_000_000n);
    expect(selected === null ? null : formatPerpPrice(selected.price)).toBe('$46,136.00');
  });

  it('falls back only to a current mark for the same market', () => {
    const now = Date.now();
    const polled = snapshot('BTC', 46_136, now);
    const older = snapshot('BTC', 46_133, now - 1_000);
    const wrongMarket = snapshot('SOL', 62, now);

    expect(selectCurrentPhoenixSnapshot('BTC', older, polled, now)).toBe(polled);
    expect(selectCurrentPhoenixSnapshot('BTC', wrongMarket, polled, now)).toBe(polled);
    expect(selectCurrentPhoenixSnapshot('BTC', wrongMarket, polled, now + 30_000)).toBeNull();
  });
});

describe('Phoenix market config reads', () => {
  function mockMarketReader(getMarket: jest.Mock) {
    jest.mocked(phoenixClient).mockReturnValue({
      api: { markets: () => ({ getMarket }) },
    } as unknown as ReturnType<typeof phoenixClient>);
  }

  it('shares concurrent reads and refreshes after the short reuse window', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const market = { symbol: 'BTC' };
    const read = jest.fn().mockResolvedValue(market);
    mockMarketReader(read);

    const first = fetchPhoenixMarketConfig('https://phoenix.example', 'BTC');
    const second = fetchPhoenixMarketConfig('https://phoenix.example', 'BTC');
    expect(second).toBe(first);
    await expect(first).resolves.toBe(market);
    await fetchPhoenixMarketConfig('https://phoenix.example', 'BTC');
    expect(read).toHaveBeenCalledTimes(1);

    now.mockReturnValue(4_000);
    await fetchPhoenixMarketConfig('https://phoenix.example', 'BTC');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('clears a failed read so a later attempt can fetch again', async () => {
    const market = { symbol: 'SOL' };
    const read = jest.fn().mockRejectedValueOnce(new Error('Rate limited')).mockResolvedValueOnce(market);
    mockMarketReader(read);

    await expect(fetchPhoenixMarketConfig('https://phoenix.example', 'SOL')).rejects.toThrow('Rate limited');
    await expect(fetchPhoenixMarketConfig('https://phoenix.example', 'SOL')).resolves.toBe(market);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
