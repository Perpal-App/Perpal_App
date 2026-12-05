import type { ActionButtonTone } from '@/components/ui/ActionButton';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';
import { colors } from '@/theme/tokens';

/** The colours the ticket can take: the trade's side, or the accent on the deposit form. */
export type TicketTone = Exclude<ActionButtonTone, 'neutral' | 'secondary'>;

/**
 * What each tone paints a chosen control with: `ink` for its label, `rim` for its edge and any filled
 * track, `wash` for a translucent fill behind it.
 *
 * The washes are the palette's own translucent greens and reds — the order book's depth fills — rather than
 * new colours, so a chosen share on a long ticket is the same green as a bid two screens back.
 */
export const TICKET_TONES: Readonly<Record<TicketTone, { readonly ink: string; readonly rim: string; readonly wash: string }>> = {
  accent: { ink: colors.accentSoft, rim: colors.accent, wash: colors.glassHighlight },
  negative: { ink: colors.negative, rim: colors.negative, wash: colors.depthAsk },
  positive: { ink: colors.positive, rim: colors.positive, wash: colors.depthBid },
};

/**
 * Every selection on the ticket follows the trade's side.
 */
export function ticketTone(side: PhoenixOrderSide): TicketTone {
  return side === 'long' ? 'positive' : 'negative';
}
