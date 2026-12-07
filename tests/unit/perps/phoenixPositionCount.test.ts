import { addFilledPhoenixPositions } from '@/integrations/perps/phoenix/phoenixPositionCount';

jest.mock('@ellipsis-labs/rise', () => ({}));
jest.mock('@/integrations/perps/phoenix/phoenixClient', () => ({}));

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
