import type { ActionButtonTone } from '@/components/ui/ActionButton';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';

/** The colours the ticket can take: the trade's side, or the accent on the deposit form. */
export type TicketTone = Exclude<ActionButtonTone, 'neutral' | 'secondary'>;


/**
 * Every selection on the ticket follows the trade's side.
 */
export function ticketTone(side: PhoenixOrderSide): TicketTone {
  return side === 'long' ? 'positive' : 'negative';
}
