import { get } from '@ellipsis-labs/rise';

import { addFilledPhoenixPositions } from '@/integrations/perps/phoenix/phoenixPositionCount';
import { fetchRecentPhoenixPositions } from '@/integrations/perps/phoenix/phoenixPositionHistory';

jest.mock('@ellipsis-labs/rise', () => ({ get: jest.fn(), PositionListResponseSchema: {} }));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({ phoenixClient: () => ({ api: {} }) }));

it('counts filled position lifecycles once across pages, including the open-to-closed transition', () => {
  const ids = new Set<string>();
  const closeKey = { slot: 2, slotIndex: 0, eventIndex: 1 };
  addFilledPhoenixPositions(ids, [
    { positionId: 'btc', status: 'open', entrySize: '0.0001', closeKey: null },
    { positionId: 'pending', status: 'open', entrySize: '0.000', closeKey: null },
  ]);
  addFilledPhoenixPositions(ids, [
    { positionId: 'btc', status: 'closed', entrySize: '0.0001', closeKey },
    { positionId: 'sol', status: 'closed', entrySize: '7', closeKey },
    { positionId: 'unverified', status: 'closed', entrySize: '3', closeKey: null },
  ]);
  expect([...ids]).toEqual(['btc', 'sol']);
});

it('queries both lifecycle states and prefers a verified close for a position on both pages', async () => {
  const open = {
    userPubkey: 'owner', traderPdaIndex: 0,
    status: 'open', positionId: 'btc', entrySize: '0.0001', closeKey: null,
  };
  const closed = {
    ...open, status: 'closed', closeKey: { slot: 2, slotIndex: 0, eventIndex: 1 },
  };
  const sol = { ...closed, positionId: 'sol' };
  const signal = new AbortController().signal;
  jest.mocked(get).mockResolvedValueOnce({ data: [open], hasMore: true })
    .mockResolvedValueOnce({ data: [closed, sol], hasMore: false });

  await expect(fetchRecentPhoenixPositions('https://phoenix.example', 'owner', signal)).resolves.toEqual([closed, sol]);
  expect(get).toHaveBeenLastCalledWith(expect.anything(), '/v1/users/owner/positions', expect.anything(), {
    params: { traderPdaIndex: 0, limit: 12, status: 'closed' }, signal,
  });
  expect(get).toHaveBeenNthCalledWith(1, expect.anything(), '/v1/users/owner/positions', expect.anything(), {
    params: { traderPdaIndex: 0, limit: 12, status: 'open' }, signal,
  });
});
