import { useMemo, useState } from 'react';

import { amountFromBaseUnits, formatAmount, truncateAmount } from '@/domain/money/amount';
import type { PhoenixOrderDraft } from '@/features/trade/hooks/usePhoenixOrderFlow';
import { entryAmount } from '@/features/trade/components/orderTicket/keypadEntry';
import type {
  PhoenixMarginMode,
  PhoenixOrderSide,
} from '@/integrations/perps/phoenix/phoenixOrder';

/** Where leverage starts on a fresh ticket, capped by what the market allows. */
const DEFAULT_LEVERAGE = 5;

/**
 * What the reader has set on the ticket, and nothing the ticket derives from it.
 *
 * `entry` is keypad text and may end in a decimal point while being edited. The selected preset stays
 * highlighted until the amount is edited by hand.
 */
export type OrderTicketDraft = {
  readonly entry: string;
  readonly leverage: number;
  readonly preset: number | null;
};

function initialDraft(maxLeverage: number): OrderTicketDraft {
  return {
    entry: '',
    leverage: Math.max(1, Math.min(DEFAULT_LEVERAGE, maxLeverage)),
    preset: null,
  };
}

/**
 * The ticket's draft, and the only ways to change it.
 *
 * Every action is a functional update, so none of them closes over a stale draft, and the set is built
 * once, so a component handed one never re-renders because it was rebuilt. None of them drops a prepared
 * plan: that is the flow's `reset`, and the ticket calls it beside each edit because only it holds both.
 */
export function useOrderTicketDraft(maxLeverage: number) {
  const [draft, setDraft] = useState(() => initialDraft(maxLeverage));

  const actions = useMemo(() => ({
    /** Clear the amount after an order lands while keeping the selected leverage. */
    clearAfterOrder: () => setDraft((current) => ({
      ...current,
      entry: '',
      preset: null,
    })),
    restart: (max: number) => setDraft(initialDraft(max)),
    setEntry: (entry: string) => setDraft((current) => ({ ...current, entry, preset: null })),
    setLeverage: (leverage: number) => setDraft((current) => ({ ...current, leverage })),
    setPreset: (preset: number, entry: string) => setDraft((current) => ({ ...current, entry, preset })),
  }), []);

  return { draft, ...actions };
}

/**
 * The share of a balance a preset commits, as a keypad entry.
 *
 * Integer arithmetic at the active form’s precision keeps Max within the available balance.
 */
export function presetEntry(availableBaseUnits: bigint, percent: number, decimals: 2 | 6): string {
  const share = BigInt(Math.max(0, Math.min(100, Math.round(percent))));
  return formatAmount(truncateAmount(amountFromBaseUnits((availableBaseUnits * share) / 100n, 6), decimals));
}

/**
 * The draft as the order flow reads it: always an opening market order.
 *
 * The ticket offers nothing else, so the order type, the limit and trigger prices, and the action are
 * fixed here in one place rather than threaded through as state no control can change. Keypad text is
 * cleaned of a trailing point on the way out, since no parser downstream accepts one.
 */
export function marketOrderDraft(
  draft: OrderTicketDraft,
  side: PhoenixOrderSide,
  marginMode: PhoenixMarginMode,
): PhoenixOrderDraft {
  return {
    action: 'open',
    collateral: entryAmount(draft.entry),
    leverage: String(draft.leverage),
    limitPrice: '',
    marginMode,
    orderType: 'market',
    side,
    stopLoss: '',
    takeProfit: '',
    tpSlEnabled: false,
    triggerPrice: '',
  };
}
