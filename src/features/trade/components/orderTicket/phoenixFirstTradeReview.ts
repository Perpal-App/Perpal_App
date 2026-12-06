import { Alert } from 'react-native';

import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import type { PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';

const sol = (lamports: bigint) => `${formatAmount(amountFromBaseUnits(lamports, 9))} SOL`;
const usdc = (units: bigint) => `${formatAmount(amountFromBaseUnits(units, 6))} USDC`;

export function reviewPhoenixActivation(quote: PhoenixActivationQuote, signal: AbortSignal): Promise<boolean> {
  const total = quote.rentLamports + quote.feeLamports;
  return review({
    title: 'Activate Phoenix',
    message: [
      `Account rent  ${sol(quote.rentLamports)}`,
      `Network fee  ${sol(quote.feeLamports)}`,
      `Total  ${sol(total)}`,
      ...(quote.canPay ? [] : ['Add SOL to your wallet to activate.']),
    ].join('\n'),
    confirm: quote.canPay ? 'Activate' : null,
  }, signal);
}

export function reviewFirstPhoenixOrder(plan: PhoenixOrderPlan, asset: string, signal: AbortSignal): Promise<boolean> {
  if (plan.networkFeeLamports === undefined) return Promise.resolve(false);
  const rent = (plan.isolated?.rentLamports ?? 0n) + (plan.walletFunding?.rentLamports ?? 0n);
  return review({
    title: `Review ${asset} ${plan.side}`,
    message: [
      `${plan.amount} ${asset} · ${plan.leverage}× ${plan.marginMode}`,
      `Collateral  ${usdc(plan.collateralBaseUnits)}`,
      `Mark price  $${plan.markPrice} · ${plan.slippagePercent}% max slippage`,
      `Est. liquidation  ${plan.risk?.liquidationPrice == null ? 'Unavailable' : `$${plan.risk.liquidationPrice}`}`,
      `Est. trading fee  ${usdc(plan.estimatedFeeBaseUnits)}`,
      `Network fee  ${sol(plan.networkFeeLamports)}`,
      ...(rent > 0n ? [`Account rent  ${sol(rent)}`] : []),
      `Quote expires  ${new Date(plan.expiresAtMs).toLocaleTimeString()}`,
    ].join('\n'),
    confirm: plan.side === 'long' ? 'Confirm long' : 'Confirm short',
  }, signal);
}

function review(
  input: { readonly title: string; readonly message: string; readonly confirm: string | null },
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const cancel = () => finish(false);
    const finish = (approved: boolean) => {
      signal.removeEventListener('abort', cancel);
      resolve(approved && !signal.aborted);
    };
    signal.addEventListener('abort', cancel, { once: true });
    Alert.alert(input.title, input.message, [
      { text: 'Back', style: 'cancel', onPress: cancel },
      ...(input.confirm === null ? [] : [{ text: input.confirm, onPress: () => finish(true) }]),
    ], { cancelable: true, onDismiss: cancel });
  });
}
