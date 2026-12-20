import type { ArenaSeat } from '@/integrations/perps-arena/protocol';

/** A lobby visit never cancels a stake. Only a verified, balance-refreshed result
 * can be dismissed, and only for the round the player explicitly left. */
export function settlementReturn(seat: ArenaSeat | null | undefined, exitId: string | null) {
  if (seat?.phase !== 'game' || seat.id !== exitId || !seat.game.result || !seat.funding) return null;
  switch (seat.funding.phase) {
    case 'result':
    case 'settling': return 'pending';
    case 'refresh': return 'refresh';
    case 'paid': return 'dismiss';
    default: return null;
  }
}
