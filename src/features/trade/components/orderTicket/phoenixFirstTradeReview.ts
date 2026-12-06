import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { askTicketConfirm } from '@/features/trade/components/orderTicket/TicketConfirm';
import type { PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';

const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
const usdc = (units: bigint) => `${formatAmount(amountFromBaseUnits(units, 6))} USDC`;

/**
 * One-time Phoenix setup: what it costs in SOL, in one figure (account rent and the network fee
 * together), and the action. When the wallet cannot pay, the action says so instead.
 */
export function reviewPhoenixActivation(quote: PhoenixActivationQuote, signal: AbortSignal): Promise<boolean> {
  return askTicketConfirm({
    title: 'Activate Phoenix',
    rows: [{ label: 'One-time cost', value: sol(quote.rentLamports + quote.feeLamports) }],
    confirm: quote.canPay ? { label: 'Activate', enabled: true } : { label: 'Not enough SOL', enabled: false },
  }, signal);
}

/**
 * A first order, which also opens accounts: the risk and the costs it carries, then the side. Only what
 * the decision needs: the liquidation estimate, the trading fee, and the SOL it takes (network fee plus
 * any account rent).
 */
export function reviewFirstPhoenixOrder(plan: PhoenixOrderPlan, asset: string, signal: AbortSignal): Promise<boolean> {
  if (plan.networkFeeLamports === undefined) return Promise.resolve(false);
  const rent = (plan.isolated?.rentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  return askTicketConfirm({
    title: `${plan.side === 'long' ? 'Long' : 'Short'} ${asset} ${plan.leverage}×`,
    rows: [
      { label: 'Liquidation', value: plan.risk?.liquidationPrice == null ? '—' : `$${plan.risk.liquidationPrice}` },
      { label: 'Trading fee', value: usdc(plan.estimatedFeeBaseUnits) },
      { label: 'Network cost', value: sol(plan.networkFeeLamports + rent) },
    ],
    confirm: { label: plan.side === 'long' ? 'Long' : 'Short', enabled: true },
  }, signal);
}
