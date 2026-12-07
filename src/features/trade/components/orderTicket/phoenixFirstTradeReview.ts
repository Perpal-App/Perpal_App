import { amountFromBaseUnits, formatAmount, formatPerpPrice, parseAmount } from '@/domain/money/amount';
import { askConfirm } from '@/components/ui/ConfirmQuestion';
import type { PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';

const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
const usdc = (units: bigint) => `${formatAmount(amountFromBaseUnits(units, 6))} USDC`;
const price = (value: string) => formatPerpPrice(parseAmount(value, 10));
const positionAction = { increase: 'Increase', reduce: 'Reduce', close: 'Close', reverse: 'Reverse' } as const;

/**
 * One-time Phoenix setup: what it costs in SOL, in one figure (account rent and the network fee
 * together), and the action. When the wallet cannot pay, the action says so instead.
 */
export function reviewPhoenixActivation(quote: PhoenixActivationQuote, signal: AbortSignal): Promise<boolean> {
  return askConfirm({
    title: 'Activate Phoenix',
    rows: [{ label: 'One-time cost', value: sol(quote.rentLamports + quote.feeLamports) }],
    confirm: quote.canPay ? { label: 'Activate', enabled: true } : { label: 'Not enough SOL', enabled: false },
  }, signal);
}

/** Review the trade before signing when its effect or setup costs need confirmation. */
export function reviewPhoenixOrder(plan: PhoenixOrderPlan, asset: string, signal: AbortSignal): Promise<boolean> {
  if (plan.networkFeeLamports === undefined) return Promise.resolve(false);
  const rent = (plan.setupRentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  const change = plan.positionChange;
  const action = change === null ? (plan.side === 'long' ? 'Long' : 'Short') : positionAction[change.kind];
  const title = change === null ? `${action} ${asset} ${plan.leverage}×`
    : `${action} ${asset} ${change.previous.side}`;
  const reducing = change?.kind === 'reduce' || change?.kind === 'close';
  const projectedSide = change?.kind === 'reduce' ? change.previous.side : plan.side;
  return askConfirm({
    title,
    rows: [
      ...(plan.marginMode === 'cross' ? [{
        label: 'Cross margin',
        value: 'Losses can affect other positions sharing this collateral.',
        stacked: true as const,
      }] : []),
      ...(reducing ? [] : [{ label: change === null ? 'Collateral' : 'Additional margin', value: usdc(plan.collateralBaseUnits) }]),
      { label: 'Order size', value: `${plan.amount} ${asset}` },
      { label: 'Mark price', value: price(plan.markPrice) },
      ...(change === null ? [] : [{
        label: 'Position after fill',
        value: change.kind === 'close' ? 'Closed' : `${change.projectedAmount} ${asset} ${projectedSide}`,
      }]),
      ...(change?.projectedEntryPrice == null ? [] : [{
        label: 'Est. average entry', value: price(change.projectedEntryPrice),
      }]),
      ...(change === null || reducing ? [] : [{ label: 'Order leverage', value: `${plan.leverage}×` }]),
      ...(plan.takeProfit === null ? [] : [{ label: 'Take-profit trigger', value: `$${plan.takeProfit.stopPrice}` }]),
      ...(plan.stopLoss === null ? [] : [{ label: 'Stop-loss trigger', value: `$${plan.stopLoss.stopPrice}` }]),
      ...(plan.stopLossLimit === undefined ? [] : [{ label: 'Stop-loss price limit', value: `$${plan.stopLossLimit}` }]),
      ...(change?.kind === 'close' ? [] : [{
        label: 'Est. liquidation', value: plan.risk?.liquidationPrice == null ? '—' : price(plan.risk.liquidationPrice),
      }]),
      ...(change === null || change.kind === 'close' ? [] : [{
        label: 'TP/SL',
        value: plan.takeProfit !== null || plan.stopLoss !== null
          ? 'The triggers above replace any existing TP/SL.'
          : 'Check TP/SL on your position after the fill.',
        stacked: true as const,
      }]),
      { label: 'Trading fee', value: usdc(plan.estimatedFeeBaseUnits) },
      { label: 'Network fee', value: sol(plan.networkFeeLamports) },
      ...(rent > 0n ? [{ label: 'Account rent', value: sol(rent) }] : []),
    ],
    confirm: { label: action, enabled: true },
  }, signal);
}
