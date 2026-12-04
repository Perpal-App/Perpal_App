import { Alert } from 'react-native';

import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import type { TradeCollateralStep } from '@/integrations/perps/tradeCollateral';

/**
 * What a collateral step says: the figures on its review, why it cannot run when it cannot, and the
 * confirmation that stands between it and a signature.
 *
 * One module so the rows on the page and the rows in the dialog are the same rows. A summary drawn one
 * way and confirmed another is how a reader ends up approving a figure they never saw.
 */
export function collateralStepRows(step: TradeCollateralStep): readonly (readonly [string, string])[] {
  return [
    ['Action', 'Deposit collateral to Phoenix'],
    ['Collateral', token(step.plan.amountBaseUnits)],
    ['Network fee', sol(step.plan.feeLamports)],
    ...(step.plan.rentLamports > 0n ? [['Account rent', sol(step.plan.rentLamports)] as const] : []),
    ['Available SOL', sol(step.plan.solBalanceLamports)],
  ];
}

/** Why the step's simulation did not pass, as a sentence the reader can act on. */
export function collateralStepBlockedMessage(step: TradeCollateralStep): string {
  if (step.plan.simulation === 'insufficient-token') {
    return `Phoenix funding requires ${token(step.plan.amountBaseUnits)}. ` +
      `Trading wallet has ${token(step.plan.tokenBalanceBaseUnits)}.`;
  }
  return `Add ${sol(step.plan.feeLamports + step.plan.rentLamports - step.plan.solBalanceLamports)} for fees and rent.`;
}

/**
 * The explicit confirmation before the step is signed. `onConfirm` runs only from its own action.
 *
 * It says plainly that this is not the order: in the trading form a deposit can be the first of two
 * signatures, and a reader who thought this one placed their trade would be wrong about their position.
 */
export function confirmCollateralStep(step: TradeCollateralStep, onConfirm: () => void): void {
  const rows = collateralStepRows(step).map(([label, value]) => `${label}: ${value}`).join('\n');
  Alert.alert(
    'Confirm deposit?',
    `${rows}\n\nOnce the deposit confirms, review the order separately.`,
    [
      { style: 'cancel', text: 'Cancel' },
      { onPress: onConfirm, text: 'Confirm and sign' },
    ],
  );
}

function token(value: bigint): string {
  return `${formatAmount(amountFromBaseUnits(value, 6))} USDC`;
}

function sol(value: bigint): string {
  return `${formatAmount(amountFromBaseUnits(value > 0n ? value : 0n, 9))} SOL`;
}
