import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { logTradeError } from '@/integrations/observability/tradeError';
import { returnIdlePhoenixCollateral, type PhoenixAutoReturnInput } from '@/integrations/perps/phoenix/phoenixAutoReturn';
import type { PhoenixPortfolioSnapshot, PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { PhoenixReleasePendingError } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { showAppToast } from '@/storage/appToast';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';

/**
 * Whether closing `closing` leaves the account with nothing open: no other position and no resting order
 * that could open one. Only then does its USDC go back to the wallet; otherwise it stays as margin.
 */
export function closeLeavesAccountFlat(
  portfolio: PhoenixPortfolioSnapshot | null,
  closing: PhoenixPosition,
  key: (position: PhoenixPosition) => string,
): boolean {
  if (portfolio === null || portfolio.positions.length !== 1) return false;
  const position = portfolio.positions[0]!;
  return key(position) === key(closing) && position.positionSequenceNumber === closing.positionSequenceNumber &&
    portfolio.orders.every((order) => order.reduceOnly);
}

/** The confirm's row for the return, from the withdrawal fee the reader is shown. */
export function returnRowValue(feeBaseUnits: bigint): string {
  return `${formatAmount(amountFromBaseUnits(feeBaseUnits, 6))} USDC`;
}

/**
 * After a confirmed close that left the account flat, its USDC goes back to the main wallet on its own:
 * the wallet refresh and notification follow the confirmed credit.
 */
export function returnFundsAfterClose(input: Omit<PhoenixAutoReturnInput, 'signal'>): void {
  const scopeToken = captureInAppNotificationScope();
  if (scopeToken === null) return;
  void returnIdlePhoenixCollateral(input).then((receipt) => {
    if (receipt === null) return;
    const amount = `${formatAmount(amountFromBaseUnits(receipt.creditedBaseUnits, 6))} USDC`;
    publishInAppNotification({
      amount,
      kind: 'funding',
      message: `${amount} is back in your wallet.`,
      outcome: 'success',
      scopeToken,
      status: 'settled',
      title: 'Back in wallet',
      toast: `${amount} back in wallet`,
      tokens: ['USDC'],
    });
  }).catch((cause: unknown) => {
    if (cause instanceof PhoenixReleasePendingError) {
      if (captureInAppNotificationScope() === scopeToken) showAppToast({ outcome: 'info', message: 'USDC return confirming…' });
      return;
    }
    logTradeError('phoenix', 'submission', cause);
    publishInAppNotification({
      kind: 'funding',
      message: cause instanceof Error ? cause.message : 'The return did not go through.',
      outcome: 'error',
      scopeToken,
      status: 'failed',
      title: 'Return to wallet failed',
      toast: 'USDC not returned yet',
      tokens: ['USDC'],
    });
  }).finally(() => requestWalletBalanceRefresh(input.account));
}
