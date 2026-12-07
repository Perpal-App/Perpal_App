import { AppState } from 'react-native';

import { confirmSignature } from '@/integrations/solana/transactionConfirmation';
import { captureInAppNotificationScope, publishInAppNotification } from '@/storage/inAppNotifications';

import { phoenixClient } from './phoenixClient';
import { refreshPhoenixPortfolioSnapshot } from './phoenixPortfolioStore';
import type { PhoenixRpc } from './phoenixTransactions';

const active = new Set<string>();

export type PhoenixTrackedOrder = {
  readonly clientOrderId: string;
  readonly signature: string;
  readonly symbol: string;
};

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
      let streamMatched = false;
      const stream = async () => {
        if (client.streams === undefined) return false;
        for await (const { fill } of client.streams.fills(input.symbol, signal)) {
          if (matchesPhoenixFill(input, { signature: fill.transactionSignature, symbol: fill.marketSymbol })) {
            streamMatched = true;
            return true;
          }
        }
        return false;
      };
      const liveFill = stream().catch(() => false);
      const rpc = { ...input, signal };
      const status = await confirmSignature({
        ...rpc, fastConfirmation: true, confirmationWindowMs: 20_000,
        failureMessage: 'The Phoenix order failed.', operation: 'phoenix_order',
      });
      if (status !== 'confirmed' || signal.aborted || captureInAppNotificationScope() !== scopeToken) return;
      const historyFill = streamMatched ? null : client.api.trades().getTraderTradesHistory(input.account, { pdaIndex: 0, limit: 10 })
        .then((result) => result.data.some((fill) =>
          matchesPhoenixFill(input, { signature: fill.signature, symbol: fill.marketSymbol })))
        .catch(() => false);
      const found = historyFill === null || await Promise.any([liveFill, historyFill].map(async (candidate) => {
        if (!await candidate) throw new Error('Fill unavailable.');
        return true;
      })).catch(() => false);
      if (!found || signal.aborted || captureInAppNotificationScope() !== scopeToken) return;
      publishInAppNotification({
        correlations: [
          { namespace: 'phoenix-order', value: input.clientOrderId },
          { namespace: 'solana-transaction', value: input.signature },
        ],
        kind: 'trade',
        message: 'Phoenix reported a fill for this order.',
        outcome: 'success',
        scopeToken,
        status: 'confirmed',
        title: `${input.symbol} fill confirmed`,
      });
      void refreshPhoenixPortfolioSnapshot({ account: input.account, apiOrigin: input.apiOrigin, forceNetwork: true })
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
