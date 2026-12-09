import { poolList, readPoolTradeActivity } from '../../../workers/gateway/src/swapTokenPools';

const origin = 'https://example.com';
const mint = 'PEPEqnuuCDbBC89p1u9vpnP1KQ2oj1xTcQBsjt9X55m';
const quote = 'So11111111111111111111111111111111111111112';
const pool = '8tk9PgbmrKLWQUSceohJkfBU4ba8JgE5oHsS1Gin1swB';
const now = Date.parse('2026-12-08T12:00:00Z');

function trade(id: string, from: string, to: string, volume: string) {
  return {
    id,
    attributes: {
      block_timestamp: '2026-12-08T11:30:00Z', from_token_address: from, to_token_address: to, volume_in_usd: volume,
    },
  };
}

it('counts and prices swaps against the selected mint across pages without double-counting', async () => {
  const buy = trade('buy', quote, mint, '1.09000000000000000051287835534635318449787473788750459796059739640741876');
  const sell = trade('sell', mint, quote, '0.17');
  const fetchPage = jest.fn(async (url: URL) => url.searchParams.has('cursor')
    ? { data: [buy, sell], meta: { next_cursor: null } }
    : { data: [buy], meta: { next_cursor: 'page-2' } });

  await expect(readPoolTradeActivity(origin, pool, mint, now, fetchPage)).resolves.toEqual({
    buys: 1, sells: 1, volume: { buyUsdMicros: '1090000', sellUsdMicros: '170000', fullHour: true },
  });
  expect(fetchPage).toHaveBeenCalledTimes(2);
});

it('withholds totals when the fixed page budget does not cover the full hour', async () => {
  let page = 0;
  const fetchPage = async () => ({ data: [], meta: { next_cursor: `page-${++page}` } });
  await expect(readPoolTradeActivity(origin, pool, mint, now, fetchPage)).resolves.toBeNull();
});

it('joins a pool to its provider brand by DEX ID, even when the token is the quote', () => {
  const logo = 'https://assets.example.com/raydium.png';
  const payload = {
    included: [{ id: 'raydium-clmm', type: 'dex', attributes: { name: 'Raydium (CLMM)' } }],
    data: [{
      attributes: { address: pool, reserve_in_usd: '42', volume_usd: { h24: '7' } },
      relationships: { quote_token: { data: { id: `solana_${mint}` } }, dex: { data: { id: 'raydium-clmm' } } },
    }],
  };
  expect(poolList(payload, mint, JSON.stringify({ raydium: logo }))).toMatchObject([
    { dex: 'Raydium (CLMM)', dexImageUrl: logo, liquidityUsd: '42', volume24hUsd: '7' },
  ]);
});
