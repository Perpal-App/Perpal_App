import { get, PositionListResponseSchema, type PositionListResponse, type PositionSummary } from '@ellipsis-labs/rise';

import { phoenixClient } from './phoenixClient';

type CountedPosition = Pick<PositionSummary, 'positionId' | 'status' | 'entrySize' | 'closeKey'>;

export function addFilledPhoenixPositions(ids: Set<string>, positions: readonly CountedPosition[]): void {
  for (const position of positions) {
    if ((position.status === 'open' || (position.status === 'closed' && position.closeKey !== null)) &&
        /^\d+(?:\.\d+)?$/u.test(position.entrySize) && /[1-9]/u.test(position.entrySize)) {
      ids.add(position.positionId);
    }
  }
}

export async function fetchPhoenixPositionCount(apiOrigin: string, account: string, signal: AbortSignal): Promise<number> {
  const api = phoenixClient(apiOrigin).api;
  const path = `/v1/users/${encodeURIComponent(account)}/positions`;
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  while (!signal.aborted) {
    const page: PositionListResponse = await get(api, path, PositionListResponseSchema, {
      params: { traderPdaIndex: 0, limit: 100, ...(cursor === null ? {} : { cursor }) },
      signal,
    });
    if (page.data.some((position) => position.userPubkey !== account || position.traderPdaIndex !== 0)) {
      throw new Error('Phoenix returned positions for another account.');
    }
    addFilledPhoenixPositions(ids, page.data);
    if (!page.hasMore) return ids.size;
    cursor = page.nextCursor;
    if (cursor === null || cursors.has(cursor)) throw new Error('Phoenix position history is incomplete.');
    cursors.add(cursor);
  }
  throw new Error('The Phoenix request was cancelled.');
}
