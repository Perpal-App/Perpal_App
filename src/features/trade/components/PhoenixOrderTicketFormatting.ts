import {
  amountFromBaseUnits,
  formatAmountWithCommas,
  formatDetailedUsd,
  parseAmount,
  truncateAmount,
} from '@/domain/money/amount';
import type {
  PhoenixOrderPlan,
  PhoenixOrderSubmission,
} from '@/integrations/perps/phoenix/phoenixOrder';
import type { InAppNotificationInput } from '@/storage/inAppNotifications';

export function usdcText(value: bigint): string {
  return `${formatAmountWithCommas(amountFromBaseUnits(value, 6))} USDC`;
}

export function priceText(value: string): string {
  try { return formatAmountWithCommas(parseAmount(value, 10)); } catch { return value; }
}

export function orderTypeText(value: PhoenixOrderPlan['orderType']): string {
  const words = value.replace('-', ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export function usdFromBaseUnits(value: bigint): string {
  return `$${formatAmountWithCommas(amountFromBaseUnits(value, 6))}`;
}

/**
 * A USDC balance as dollars and cents — `$2,534.41` — truncated rather than rounded, so a balance on
 * display is never a fraction of a cent more than what is there.
 */
export function usdCentsText(value: bigint): string {
  return formatDetailedUsd(truncateAmount(amountFromBaseUnits(value, 6), 2));
}

/**
 * What `collateral × leverage` comes to, before the venue's lot rounding.
 *
 * The same product the plan starts from — `preparePhoenixOrder` sizes an opening order off exactly
 * this — which is why it is marked approximate rather than exact: the plan then rounds the size down
 * to the market's lot, so the notional that is signed can come in slightly under this and never over.
 * The exact figure is on the prepared order.
 */
export function positionSizeEstimate(collateral: string, leverage: number): string {
  if (!Number.isInteger(leverage) || leverage < 1) return '--';
  try {
    const base = parseAmount(collateral, 6).baseUnits;
    return base <= 0n ? '--' : `≈ ${usdCentsText(base * BigInt(leverage))}`;
  } catch {
    return '--';
  }
}

/**
 * The two lines of the post-trade confirmation.
 *
 * `placed` and `filled` are not interchangeable and the status decides which is true. A fresh market
 * order normally comes back `accepted` — Phoenix has the request and its final state is still
 * reconciling — so "placed" is the honest word for it, and only a status that really is a fill says
 * filled. Getting this wrong would be the screen claiming an execution the venue has not reported.
 *
 * The size is `plan.amount` exactly as signed, not a rounded version of it: the figure the reader is
 * shown after the fact has to be the figure that went to the venue.
 */
export function orderPlacedCopy(
  plan: PhoenixOrderPlan,
  baseAsset: string,
  status: PhoenixOrderSubmission['orderStatus'],
): { readonly detail: string; readonly headline: string } {
  const filled = status === 'filled' || status === 'partially_filled';
  const verb = plan.action === 'close'
    ? `Close ${plan.side}`
    : plan.side === 'long' ? 'Buy' : 'Sell';
  return {
    detail: `${verb} ${plan.amount} ${baseAsset} for ${usdFromBaseUnits(plan.notionalBaseUnits)}`,
    headline: `Your ${orderTypeText(plan.orderType).toLowerCase()} order has been ${
      filled ? 'filled' : 'submitted'
    }`,
  };
}

export function accountHealthText(value: bigint): string {
  const whole = value / 100n;
  const fraction = (value % 100n).toString().padStart(2, '0');
  return `${whole}.${fraction}%`;
}

export function orderSubmissionNotification(
  plan: PhoenixOrderPlan,
  baseAsset: string,
  status: PhoenixOrderSubmission['orderStatus'],
): Pick<InAppNotificationInput, 'amount' | 'kind' | 'message' | 'outcome' | 'status' | 'title' | 'toast' | 'tokens' | 'trade'> {
  const change = plan.positionChange;
  const closing = plan.action === 'close' || change?.kind === 'close';
  const reducing = closing || change?.kind === 'reduce';
  const trade = {
    symbol: plan.symbol,
    side: reducing && change !== null ? change.previous.side : plan.side,
    ...(closing ? { action: 'close' as const } : change === null ? { action: plan.action } : {}),
    price: `$${plan.orderType === 'limit' && plan.orderPrice !== null ? plan.orderPrice : plan.markPrice}`,
    // What it put up and at what multiple, for the history row's value and its details.
    ...(!reducing && plan.collateralBaseUnits > 0n
      ? { collateral: formatDetailedUsd(amountFromBaseUnits(plan.collateralBaseUnits, 6)), leverage: plan.leverage }
      : {}),
  };
  if (status === 'submitted') return {
    kind: 'trade', message: 'Solana received your order.', outcome: 'info',
    status: 'submitted', title: 'Order submitted', toast: 'Order submitted',
    amount: `${plan.amount} ${baseAsset}`, tokens: [baseAsset], trade,
  };
  const accepted = status === 'accepted';
  const side = plan.side === 'long' ? 'Long' : 'Short';
  return {
    amount: `${plan.amount} ${baseAsset}`,
    tokens: [baseAsset],
    trade,
    // One short line for the bar, under its 30-character limit: what happened, to which market.
    toast: status === 'rejected' ? `${baseAsset} order rejected`
      : status === 'cancelled' ? `${baseAsset} order cancelled`
        : accepted ? (closing ? `${baseAsset} close sent` : `${baseAsset} order sent`)
          : closing ? `${baseAsset} position closed`
            : change !== null ? `${baseAsset} position updated` : `${side} ${baseAsset} opened`,
    kind: 'trade',
    outcome: status === 'rejected' ? 'error' : accepted || status === 'cancelled' ? 'info' : 'success',
    status: status === 'rejected'
      ? 'failed'
      : status === 'open' || status === 'partially_filled'
        ? 'accepted'
        : status,
    title: status === 'rejected'
      ? 'Order rejected'
      : status === 'cancelled'
        ? 'Order already cancelled'
        : accepted
          ? 'Order request accepted'
          : closing ? 'Close order confirmed'
            : change !== null ? 'Position update confirmed' : 'Open order confirmed',
    message: accepted
      ? `Solana confirmed the ${baseAsset} transaction. Check History for fills.`
      : `${baseAsset} ${plan.side} order is ${status.replace('_', ' ')}.`,
  };
}
