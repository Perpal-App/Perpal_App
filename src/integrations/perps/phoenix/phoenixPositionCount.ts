import type { PositionListResponse, PositionSummary } from '@ellipsis-labs/rise';

import { fetchPhoenixPositionPage, isFilledPhoenixPosition } from './phoenixPositionHistory';

type CountedPosition = Pick<PositionSummary, 'positionId' | 'status' | 'entrySize' | 'closeKey'>;

export function addFilledPhoenixPositions(ids: Set<string>, positions: readonly CountedPosition[]): void {
  for (const position of positions) {
    if (isFilledPhoenixPosition(position)) ids.add(position.positionId);
  }
}

export async function fetchPhoenixPositionCount(apiOrigin: string, account: string, signal: AbortSignal): Promise<number> {
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  while (!signal.aborted) {
    const page: PositionListResponse = await fetchPhoenixPositionPage(apiOrigin, account, signal, {
      limit: 100, ...(cursor === null ? {} : { cursor }),
    });
    addFilledPhoenixPositions(ids, page.data);
    if (!page.hasMore) return ids.size;
    cursor = page.nextCursor;
    if (cursor === null || cursors.has(cursor)) throw new Error('Phoenix position history is incomplete.');
    cursors.add(cursor);
  }
  throw new Error('The Phoenix request was cancelled.');
}
