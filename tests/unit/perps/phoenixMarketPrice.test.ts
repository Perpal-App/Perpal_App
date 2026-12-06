import { formatPerpPrice } from '@/domain/money/amount';
import { selectCurrentPhoenixSnapshot, toPhoenixSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';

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
