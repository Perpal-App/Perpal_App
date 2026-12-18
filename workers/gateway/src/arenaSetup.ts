import {
  INITIAL_SETUP, OPENING_EQUITY, isPaperOrder, openingPhase, sameOrder, type RoundRequest, type Setup,
} from '../../../src/integrations/perps-arena/game';

/** The gateway stores only a player's own paper terms. Saving cannot authorize an entry. */
export function saveSetup(
  previous: Setup | undefined, request: Extract<RoundRequest, { action: 'setup' }>,
  start: number | null, now: number,
): Setup | null {
  const current = previous ?? INITIAL_SETUP;
  if (openingPhase(start, now) !== 'setup' || request.revision !== current.revision ||
      !isPaperOrder(request.order) || BigInt(request.order.margin) > BigInt(OPENING_EQUITY)) return null;
  return { revision: current.revision + 1, order: request.order };
}

export function canLockSide(
  setup: Setup | undefined, request: Extract<RoundRequest, { action: 'move' }>,
  start: number | null, now: number, chartAt: number | undefined,
) {
  return openingPhase(start, now) === 'side' && request.timing === 'start' &&
    (request.move === 'long' || request.move === 'short') && request.tick === 0 && request.sequence === 0 &&
    isPaperOrder(request.order) && sameOrder(request.order, (setup ?? INITIAL_SETUP).order) &&
    chartAt !== undefined && chartAt >= now - 3_000 && chartAt <= now + 1_000;
}
