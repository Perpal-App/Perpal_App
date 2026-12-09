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
  page: { readonly limit: number; readonly cursor?: string; readonly status?: 'closed' },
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
  const page = await fetchPhoenixPositionPage(apiOrigin, account, signal, { limit: limit * 2 });
  const positions = page.data.filter(isFilledPhoenixPosition);
  // Phoenix lists open positions first. Read recent closes separately if the open ones fill the page.
  if (!page.hasMore || positions.filter((position) => position.status === 'closed').length >= limit) {
    return positions;
  }
  const closed = await fetchPhoenixPositionPage(apiOrigin, account, signal, { limit, status: 'closed' });
  const combined = new Map(positions.map((position) => [position.positionId, position]));
  for (const position of closed.data) {
    if (position.status === 'closed' && isFilledPhoenixPosition(position)) {
      combined.set(position.positionId, position);
    }
  }
  return [...combined.values()];
}
