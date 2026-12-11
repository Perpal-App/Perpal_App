import { AppState } from 'react-native';

import { logTradeTiming, type TradeTimingContext } from '@/integrations/observability/tradeTiming';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { captureInAppNotificationScope, publishInAppNotification } from '@/storage/inAppNotifications';

import { phoenixClient } from './phoenixClient';
import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import { isPhoenixActionInProgress, withPhoenixAction, type PhoenixRpc } from './phoenixTransactions';

const active = new Set<string>();

export type PhoenixTrackedOrder = {
  readonly clientOrderId: string;
  readonly signature: string;
  readonly symbol: string;
  /** What the order does, when known, so the fill toast can describe the position. */
  readonly action?: 'open' | 'close' | 'update';
  readonly side?: 'long' | 'short';
  readonly subaccountIndex?: number;
};

/** The fill's one-line toast: the position opened or closed, or plainly filled when that is not known. */
export function phoenixFillToast(order: Pick<PhoenixTrackedOrder, 'action' | 'side' | 'symbol'>): string {
  if (order.action === 'close') return `${order.symbol} position closed`;
  if (order.action === 'update') return `${order.symbol} position updated`;
  if (order.action === 'open') return `${order.side === 'short' ? 'Short' : 'Long'} ${order.symbol} opened`;
  return `${order.symbol} filled`;
}

export function matchesPhoenixFill(order: PhoenixTrackedOrder, fill: {
  readonly signature: string | null;
  readonly symbol: string;
}): boolean {
  return order.signature === fill.signature && order.symbol === fill.symbol;
}

/** A socket fill is paired with chain confirmation before publishing to the signed-in account. */
export function watchPhoenixOrder(input: Omit<PhoenixRpc, 'signal'> & PhoenixTrackedOrder & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly timing?: TradeTimingContext;
}) {
  if (active.has(input.signature) || AppState.currentState !== 'active') return;
  const scopeToken = captureInAppNotificationScope();
  if (scopeToken === null) return;
  active.add(input.signature);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const timeout = setTimeout(() => lifetime.abort(), 40_000);
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') lifetime.abort();
  });

  void (async () => {
    try {
      const client = phoenixClient(input.apiOrigin);
      const timing = input.timing;
      let fillObserved = false;
      const observeFill = () => {
        if (!fillObserved && timing !== undefined) {
          logTradeTiming(timing, 'intent_to_first_fill_observed', timing.intentStartedAtMs, 'ok');
        }
        fillObserved = true;
        return true;
      };
      const stream = async () => {
        if (client.streams === undefined) return false;
        for await (const { fill } of client.streams.fills(input.symbol, signal)) {
          if (matchesPhoenixFill(input, { signature: fill.transactionSignature, symbol: fill.marketSymbol })) {
            return observeFill();
          }
        }
        return false;
      };
      const liveFill = stream().catch(() => false);
      const rpc = { ...input, signal };
      let slot: number | undefined;
      const status = await confirmSignature({
        ...rpc, fastConfirmation: true, confirmationWindowMs: 20_000,
        failureMessage: 'The Phoenix order failed.', operation: 'phoenix_order',
        onConfirmedSlot: (confirmedSlot) => {
          slot = confirmedSlot;
          requestWalletBalanceRefresh(input.account, confirmedSlot);
        },
      });
      if (status !== 'confirmed' || signal.aborted || captureInAppNotificationScope() !== scopeToken) return;
      if (timing !== undefined) {
        logTradeTiming(timing, 'intent_to_chain_confirmation', timing.intentStartedAtMs, 'ok');
      }
      const readHistory = async () => {
        const result = await client.api.trades().getTraderTradesHistory(input.account, { pdaIndex: 0, limit: 10 })
          .catch(() => null);
        return !signal.aborted && (result?.data.some((fill) =>
          matchesPhoenixFill(input, { signature: fill.signature, symbol: fill.marketSymbol })) === true) && observeFill();
      };
      const historyFill = fillObserved ? null : readHistory().then(async (found) => {
        if (found || signal.aborted) return found;
        // History can trail confirmation by a slot. Give a missed socket event one bounded fallback.
        await new Promise((resolve) => setTimeout(resolve, 800));
        return !signal.aborted && (fillObserved || await readHistory());
      });
      const found = historyFill === null || await Promise.any([liveFill, historyFill].map(async (candidate) => {
        if (!await candidate) throw new Error('Fill unavailable.');
        return true;
      })).catch(() => false);
      if (!found || signal.aborted || captureInAppNotificationScope() !== scopeToken) return;
      if (timing !== undefined) {
        logTradeTiming(timing, 'intent_to_fill_confirmed', timing.intentStartedAtMs, 'ok');
      }
      const { action, side, subaccountIndex, symbol } = input;
      publishConfirmedPortfolioActivity(input.account, 'perps',
        slot !== undefined && subaccountIndex !== undefined && side !== undefined && (action === 'open' || action === 'close')
          ? { action, side, subaccountIndex, symbol, slot, observedAtMs: Date.now() } : undefined);
      publishInAppNotification({
        correlations: [
          { namespace: 'phoenix-order', value: input.clientOrderId },
          { namespace: 'solana-transaction', value: input.signature },
        ],
        kind: 'trade',
        message: 'A fill was confirmed.',
        tokens: [input.symbol],
        outcome: 'success',
        scopeToken,
        status: 'confirmed',
        title: `${input.symbol} fill confirmed`,
        toast: phoenixFillToast(input),
      });
      void refreshPhoenixPortfolioSnapshot({
        account: input.account, apiOrigin: input.apiOrigin, forceNetwork: true,
        ...(slot === undefined ? {} : { minimumSlot: slot }),
      })
        .catch(() => undefined);
    } catch {
      // The durable transaction recovery loop owns submission errors and expiry.
    } finally {
      lifetime.abort();
      clearTimeout(timeout);
      subscription.remove();
      active.delete(input.signature);
    }
  })();
}

export async function recoverPhoenixSubmission(input: PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
}): Promise<{
  readonly clientOrderId: string;
  readonly signature: string;
  readonly status: 'confirmed' | 'failed' | 'expired' | 'pending' | 'rejected';
  readonly confirmedSlot?: number;
  readonly symbol?: string;
  readonly delegation?: 'enable' | 'revoke';
} | null> {
  if (isPhoenixActionInProgress(input.account)) return null;
  const pending = await readPendingTradeAction(input.account, 'phoenix');
  if ((pending?.kind !== 'phoenix-order' && pending?.kind !== 'phoenix-registration') ||
      isPhoenixActionInProgress(input.account)) return null;
  if (pending.orderMarket !== undefined) watchPhoenixOrder({
    ...input, signature: pending.signature, clientOrderId: pending.idempotencyKey, symbol: pending.orderMarket,
  });
  return withPhoenixAction(input.account, async () => {
    let confirmedSlot: number | undefined;
    const result: { order?: { clientOrderId: string; signature: string; symbol?: string; delegation?: 'enable' | 'revoke' } } = {};
    const status = await reconcilePendingTradeAction({
      ...input, owner: input.account, provider: 'phoenix',
      onConfirmedSlot: (slot) => { confirmedSlot = slot; },
      onRecord: (record) => {
        if (record.kind === 'phoenix-order') {
          result.order = {
            clientOrderId: record.idempotencyKey,
            signature: record.signature,
            ...(record.orderMarket === undefined ? {} : { symbol: record.orderMarket }),
            ...(record.phoenixDelegation === undefined ? {} : { delegation: record.phoenixDelegation }),
          };
        }
      },
    }).catch((cause: unknown) => {
      if (cause instanceof TransactionSigningError) {
        if (cause.code === 'transaction_failed') return 'failed' as const;
        if (cause.code === 'submission_rejected') return 'rejected' as const;
      }
      throw cause;
    });
    return result.order !== undefined &&
      (status === 'confirmed' || status === 'failed' || status === 'expired' || status === 'rejected' ||
        (status === 'pending' && result.order.symbol !== undefined))
      ? { ...result.order, status, ...(confirmedSlot === undefined ? {} : { confirmedSlot }) } : null;
  });
}
