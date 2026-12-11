import { get, PositionListResponseSchema, type PositionSummary } from '@ellipsis-labs/rise';

import { phoenixClient } from './phoenixClient';

export const PHOENIX_POSITION_HISTORY_LIMIT = 12;

type CountedPosition = Pick<PositionSummary, 'status' | 'entrySize' | 'closeKey'>;

export function isFilledPhoenixPosition(position: CountedPosition): boolean {
  return (position.status === 'open' || (position.status === 'closed' && position.closeKey !== null)) &&
    /^\d+(?:\.\d+)?$/u.test(position.entrySize) && /[1-9]/u.test(position.entrySize);
}

export async function fetchPhoenixPositionPage(
  apiOrigin: string,
  account: string,
  signal: AbortSignal,
  page: { readonly limit: number; readonly cursor?: string; readonly status?: 'open' | 'closed' },
) {
  const result = await get(
    phoenixClient(apiOrigin).api,
    `/v1/users/${encodeURIComponent(account)}/positions`,
    PositionListResponseSchema,
    { params: { traderPdaIndex: 0, ...page }, signal },
  );
  if (result.data.some((position) => position.userPubkey !== account || position.traderPdaIndex !== 0)) {
    throw new Error('Phoenix returned positions for another account.');
  }
  return result;
}

export async function fetchRecentPhoenixPositions(
  apiOrigin: string,
  account: string,
  signal: AbortSignal,
): Promise<readonly PositionSummary[]> {
  const limit = PHOENIX_POSITION_HISTORY_LIMIT;
  const [open, closed] = await Promise.all([
    fetchPhoenixPositionPage(apiOrigin, account, signal, { limit, status: 'open' }),
    fetchPhoenixPositionPage(apiOrigin, account, signal, { limit, status: 'closed' }),
  ]);
  const combined = new Map([...open.data, ...closed.data].filter(isFilledPhoenixPosition)
    .map((position) => [position.positionId, position]));
  return [...combined.values()];
}
