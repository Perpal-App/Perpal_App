import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { askConfirm } from '@/components/ui/ConfirmQuestion';
import type { PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';

const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
const usdc = (units: bigint) => `${formatAmount(amountFromBaseUnits(units, 6))} USDC`;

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

/**
 * Review the first order and any later order that requires a new account or rent.
 */
export function reviewPhoenixOrder(plan: PhoenixOrderPlan, asset: string, signal: AbortSignal): Promise<boolean> {
  if (plan.networkFeeLamports === undefined) return Promise.resolve(false);
  const rent = (plan.setupRentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  return askConfirm({
    title: `${plan.side === 'long' ? 'Long' : 'Short'} ${asset} ${plan.leverage}×`,
    rows: [
      { label: plan.isolated === null ? 'Collateral' : 'Isolated margin', value: usdc(plan.collateralBaseUnits) },
      { label: 'Position size', value: `${plan.amount} ${asset}` },
      ...(plan.takeProfit === null ? [] : [{ label: 'Take-profit trigger', value: `$${plan.takeProfit.stopPrice}` }]),
      ...(plan.stopLoss === null ? [] : [{ label: 'Stop-loss trigger', value: `$${plan.stopLoss.stopPrice}` }]),
      ...(plan.stopLossLimit === undefined ? [] : [{ label: 'Stop-loss price limit', value: `$${plan.stopLossLimit}` }]),
      { label: 'Liquidation', value: plan.risk?.liquidationPrice == null ? '—' : `$${plan.risk.liquidationPrice}` },
      { label: 'Trading fee', value: usdc(plan.estimatedFeeBaseUnits) },
      { label: 'Network fee', value: sol(plan.networkFeeLamports) },
      ...(rent > 0n ? [{ label: 'Account rent', value: sol(rent) }] : []),
    ],
    confirm: { label: plan.side === 'long' ? 'Long' : 'Short', enabled: true },
  }, signal);
}
