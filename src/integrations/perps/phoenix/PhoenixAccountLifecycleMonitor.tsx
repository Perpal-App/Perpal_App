import { PhoenixHttpError } from '@ellipsis-labs/rise';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { readAppConfig } from '@/config/appConfig';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { usePhoenixOrderSettlement } from '@/integrations/perps/phoenix/usePhoenixOrderSettlement';
import {
  isPhoenixRateLimited,
  PhoenixPortfolioDecodeError,
  phoenixRetryDelay,
} from '@/integrations/perps/phoenix/phoenixApi';
import {
  fetchPhoenixActivity,
  type PhoenixBalanceActivity,
  type PhoenixTradeActivity,
} from '@/integrations/perps/phoenix/phoenixActivity';
import {
  clearPhoenixActivitySnapshot,
  markPhoenixActivityUnavailable,
  publishPhoenixActivitySnapshot,
} from '@/integrations/perps/phoenix/phoenixActivityStore';
import {
  phoenixLifecycleEventKey,
  phoenixLifecycleScope,
  readPhoenixLifecycleCheckpoint,
  writePhoenixLifecycleCheckpoint,
  type PhoenixLifecycleCheckpoint,
} from '@/integrations/perps/phoenix/phoenixLifecycleCheckpoint';
import {
  recoverPhoenixDepositLifecycle,
} from '@/integrations/perps/phoenix/phoenixDepositSettlement';
import {
  phoenixPositionFingerprint,
  type PhoenixOpenOrder,
  type PhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolio';
import { phoenixOrderKey } from '@/integrations/perps/phoenix/phoenixOrderReconciliation';
import {
  clearPhoenixPortfolioSnapshot,
  refreshPhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
  readInAppNotificationStatus,
  type InAppNotificationCorrelation,
  type InAppNotificationScopeToken,
} from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';
import { publishConfirmedPortfolioActivity } from '@/storage/confirmedPortfolioActivity';

const REFRESH_INTERVAL_MS = 5_000;
const ACTIVITY_RETRY_MS = 2_000;
const MAX_RETRY_INTERVAL_MS = 30_000;
const BACKFILL_AFTER_MS = 60_000;

/**
 * Reconciles the Phoenix account independently of whichever screen is visible.
 *
 * React Native cannot guarantee JavaScript execution after the OS suspends the app. This monitor
 * therefore polls only while active, aborts immediately on identity/config/background changes,
 * and performs an authoritative catch-up as soon as the app returns to the foreground. It does
 * not claim to replace server-backed push notifications.
 */
export function PhoenixAccountLifecycleMonitor({ account, legacy = false }: { readonly account: string | null; readonly legacy?: boolean }) {
  const session = useTradingSession();
  const config = readAppConfig();
  const ownerAddress = session.mainWalletAddress;
  const signer = legacy ? session.previousWalletSigner : session.signer;
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const network = config.ok ? config.value.cluster : null;
  usePhoenixOrderSettlement({ account, apiOrigin, onConfirmed: requestWalletBalanceRefresh, rpcUrl, signer });

  useEffect(() => {
    if (
      account === null ||
      signer === null ||
      ownerAddress === null ||
      network === null ||
      apiOrigin.length === 0 ||
      rpcUrl.length === 0
    ) return undefined;

    const scope = phoenixLifecycleScope({ account, network, ownerAddress });
    const notificationScope = captureInAppNotificationScope();
    let checkpoint = readPhoenixLifecycleCheckpoint(scope);
    let previousPortfolio: PhoenixPortfolioSnapshot | null = null;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = AppState.currentState === 'active';
    let disposed = false;
    let failures = 0;
    let lastLoggedFailure: string | null = null;
    let needsBackfill = checkpoint === null ||
      Date.now() - checkpoint.updatedAtMs > BACKFILL_AFTER_MS;

    const stopPending = () => {
      controller?.abort();
      controller = null;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const schedule = (delayMs: number) => {
      if (disposed || !active) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), delayMs);
    };

    const refresh = async () => {
      if (disposed || !active) return;
      stopPending();
      const request = new AbortController();
      controller = request;
      let stage: 'portfolio' | 'activity' | 'reconcile' = 'reconcile';

      try {
        const mode = needsBackfill ? 'backfill' : 'latest';
        const [portfolioResult, activityResult] = await Promise.allSettled([
          refreshPhoenixPortfolioSnapshot({
            account,
            apiOrigin,
            signal: request.signal,
          }),
          fetchPhoenixActivity(apiOrigin, account, request.signal, mode).then(
            (activity) => {
              if (!disposed && !request.signal.aborted && controller === request) {
                publishPhoenixActivitySnapshot({ account, activity, apiOrigin });
              }
              return activity;
            },
            (cause: unknown) => {
              if (!disposed && !request.signal.aborted && controller === request) {
                markPhoenixActivityUnavailable({ account, apiOrigin });
              }
              throw cause;
            },
          ),
        ]);
        if (disposed || request.signal.aborted || controller !== request) return;
        const portfolio = portfolioResult.status === 'fulfilled' ? portfolioResult.value : null;
        const deposit = portfolio === null ? null : await recoverPhoenixDepositLifecycle({
          account,
          apiOrigin,
          portfolio,
          rpcUrl,
          signal: request.signal,
          signer,
        }).catch(() => null);
        if (disposed || request.signal.aborted || controller !== request) return;
        if (deposit?.status === 'credited' && deposit.fast && deposit.signature !== null) {
          publishInAppNotification({
            correlations: [{ namespace: 'solana-transaction', value: deposit.signature }],
            kind: 'funding',
            message: 'USDC is available for trading.',
            outcome: 'success',
            scopeToken: notificationScope,
            status: 'settled',
            title: 'Phoenix deposit credited',
          });
        } else if (deposit?.status === 'failed' && deposit.fast && deposit.signature !== null) {
          publishInAppNotification({
            correlations: [{ namespace: 'solana-transaction', value: deposit.signature }],
            kind: 'funding',
            message: 'USDC stayed at source. A network fee may apply.',
            outcome: 'error',
            scopeToken: notificationScope,
            status: 'failed',
            title: 'Phoenix deposit failed',
          });
        }

        // Account funding is safety-critical and is settled even when the independent history feed is
        // unavailable. The old ordering threw on activity first, so one history timeout could stop a
        // confirmed deposit from being reconciled and published to the market ticket.
        if (activityResult.status === 'rejected') {
          stage = 'activity';
          throw activityResult.reason;
        }
        const activity = activityResult.value;

        if (checkpoint === null) {
          // A partial first read cannot establish which feed is empty and which failed. Wait for
          // one complete baseline instead of replaying old history as new notifications.
          if (!activity.incomplete) {
            checkpoint = checkpointFromActivity(activity.trades, activity.balances);
            writePhoenixLifecycleCheckpoint(scope, checkpoint);
            needsBackfill = false;
          }
        } else {
          const previousCheckpoint = checkpoint;
          const newTrades = unseenTrades(activity.trades, checkpoint.tradeKeys);
          const newBalances = unseenBalances(activity.balances, checkpoint.balanceKeys);

          if (newTrades.length > 0) publishConfirmedPortfolioActivity(account, 'perps');
          for (const trade of chronological(newTrades)) publishTrade(trade, notificationScope);
          for (const balance of chronological(newBalances)) {
            publishBalance(balance, notificationScope);
          }
          if (portfolio !== null) reconcilePortfolio(previousPortfolio, portfolio, newTrades, notificationScope);

          const merged = mergeCheckpoint(previousCheckpoint, activity.trades, activity.balances);
          checkpoint = activity.incomplete
            ? { ...merged, updatedAtMs: previousCheckpoint.updatedAtMs }
            : merged;
          if (!activity.incomplete) writePhoenixLifecycleCheckpoint(scope, checkpoint);
          needsBackfill = activity.incomplete;
        }
        if (portfolioResult.status === 'rejected') {
          stage = 'portfolio';
          throw portfolioResult.reason;
        }
        previousPortfolio = portfolioResult.value;
        if (!activity.incomplete) lastLoggedFailure = null;
        failures = activity.incomplete ? failures + 1 : 0;
        schedule(activity.retryAfterMs ?? (activity.incomplete
          ? phoenixRetryDelay(null, failures, ACTIVITY_RETRY_MS, MAX_RETRY_INTERVAL_MS)
          : legacy && !portfolioResult.value.initialized ? MAX_RETRY_INTERVAL_MS : REFRESH_INTERVAL_MS));
      } catch (cause) {
        if (disposed || request.signal.aborted || controller !== request) return;
        failures += 1;
        // No account identifiers or provider payloads are logged here. The visible screen keeps
        // its last authoritative snapshot while the bounded retry loop recovers.
        const errorName = cause instanceof Error ? cause.name : typeof cause;
        const failedStage = cause instanceof PhoenixPortfolioDecodeError ? cause.stage : stage;
        const status = cause instanceof PhoenixHttpError ? cause.status : undefined;
        const failureKey = `${failedStage}:${errorName}:${status ?? ''}`;
        if (__DEV__ && !isPhoenixRateLimited(cause) && failureKey !== lastLoggedFailure) {
          lastLoggedFailure = failureKey;
          console.warn('[Perpal Phoenix lifecycle refresh failed]', {
            errorName,
            stage: failedStage,
            status,
          });
        }
        schedule(phoenixRetryDelay(
          cause,
          failures,
          failedStage === 'activity' ? ACTIVITY_RETRY_MS : REFRESH_INTERVAL_MS,
          MAX_RETRY_INTERVAL_MS,
        ));
      } finally {
        if (controller === request) controller = null;
      }
    };

    const onAppState = (state: AppStateStatus) => {
      const nextActive = state === 'active';
      if (nextActive === active) return;
      active = nextActive;
      if (!active) {
        stopPending();
        return;
      }
      needsBackfill = checkpoint === null ||
        Date.now() - checkpoint.updatedAtMs > BACKFILL_AFTER_MS;
      void refresh();
    };

    const subscription = AppState.addEventListener('change', onAppState);
    if (active) void refresh();

    return () => {
      disposed = true;
      active = false;
      stopPending();
      clearPhoenixActivitySnapshot(apiOrigin, account);
      clearPhoenixPortfolioSnapshot(apiOrigin, account);
      subscription.remove();
    };
  }, [account, apiOrigin, legacy, network, ownerAddress, rpcUrl, signer]);

  return null;
}

function checkpointFromActivity(
  trades: readonly PhoenixTradeActivity[],
  balances: readonly PhoenixBalanceActivity[],
): PhoenixLifecycleCheckpoint {
  return {
    balanceKeys: balances.map(balanceEventKey),
    tradeKeys: trades.map(tradeEventKey),
    updatedAtMs: Date.now(),
    version: 1,
  };
}

function mergeCheckpoint(
  previous: PhoenixLifecycleCheckpoint,
  trades: readonly PhoenixTradeActivity[],
  balances: readonly PhoenixBalanceActivity[],
): PhoenixLifecycleCheckpoint {
  return {
    balanceKeys: unique([...balances.map(balanceEventKey), ...previous.balanceKeys]),
    tradeKeys: unique([...trades.map(tradeEventKey), ...previous.tradeKeys]),
    updatedAtMs: Date.now(),
    version: 1,
  };
}

function unseenTrades(
  trades: readonly PhoenixTradeActivity[],
  seen: readonly string[],
): readonly PhoenixTradeActivity[] {
  const known = new Set(seen);
  return trades.filter((item) => !known.has(tradeEventKey(item)));
}

function unseenBalances(
  balances: readonly PhoenixBalanceActivity[],
  seen: readonly string[],
): readonly PhoenixBalanceActivity[] {
  const known = new Set(seen);
  return balances.filter((item) => !known.has(balanceEventKey(item)));
}

function tradeEventKey(item: PhoenixTradeActivity): string {
  return phoenixLifecycleEventKey('trade', String(item.historyId));
}

function balanceEventKey(item: PhoenixBalanceActivity): string {
  return phoenixLifecycleEventKey('balance', balanceEventId(item));
}

function balanceEventId(item: PhoenixBalanceActivity): string {
  return `${item.createdAtMs}:${item.eventType}:${item.amount}:${item.balance}`;
}

function publishTrade(
  trade: PhoenixTradeActivity,
  scopeToken: InAppNotificationScopeToken | null,
): void {
  const direction = trade.side.endsWith('long') ? 'long' : 'short';
  const opening = trade.side.startsWith('open');
  const correlation: InAppNotificationCorrelation = {
    namespace: 'phoenix-trade',
    value: String(trade.historyId),
  };

  if (trade.cause === 'market_liquidation' || trade.cause === 'backstop_liquidation') {
    publishInAppNotification({
      correlations: [correlation], kind: 'trade', outcome: 'error', status: 'liquidated',
      scopeToken,
      title: `${trade.symbol} liquidated`,
      message: `Phoenix confirmed the ${direction} position liquidation.`,
    });
    return;
  }
  if (trade.cause === 'settlement') {
    publishInAppNotification({
      correlations: [correlation], kind: 'trade', outcome: 'info', status: 'settled',
      scopeToken,
      title: `${trade.symbol} settled`,
      message: `Phoenix confirmed settlement of the ${direction} position.`,
    });
    return;
  }
  publishInAppNotification({
    correlations: [correlation], kind: 'trade', outcome: 'success', status: 'filled',
    scopeToken,
    title: `${trade.symbol} ${opening ? 'open' : 'close'} filled`,
    message: `Phoenix filled the ${direction} ${opening ? 'open' : 'close'} order.`,
  });
}

function publishBalance(
  item: PhoenixBalanceActivity,
  scopeToken: InAppNotificationScopeToken | null,
): void {
  // Moving collateral inside Phoenix is reflected by the trade and activity rows.
  if (item.eventType === 'subaccount_transfer') return;
  const correlation: InAppNotificationCorrelation = {
    namespace: 'phoenix-balance',
    value: balanceEventId(item),
  };
  if (item.eventType === 'withdraw') {
    publishInAppNotification({
      correlations: [correlation], kind: 'withdrawal', outcome: 'success', status: 'settled',
      scopeToken,
      title: 'Trading withdrawal settled',
      message: 'Phoenix confirmed the trading-account withdrawal.',
    });
    return;
  }
  if (item.eventType === 'deposit' || item.eventType === 'deposit_release') {
    publishInAppNotification({
      correlations: [correlation], kind: 'funding', outcome: 'success', status: 'settled',
      scopeToken,
      title: item.eventType === 'deposit' ? 'Trading deposit confirmed' : 'Trading funds available',
      message: 'Phoenix confirmed the trading-account balance update.',
    });
    return;
  }
  if (item.eventType === 'funding' || item.eventType === 'payout') {
    publishInAppNotification({
      correlations: [correlation], kind: 'funding', outcome: 'info', status: 'settled',
      scopeToken,
      title: item.eventType === 'funding' ? 'Funding payment settled' : 'Trading balance updated',
      message: 'Phoenix confirmed the account balance event.',
    });
    return;
  }
  if (['trade', 'market_liquidation', 'backstop_liquidation', 'adl_liquidation']
    .includes(item.eventType)) return;
  publishInAppNotification({
    correlations: [correlation], kind: 'funding', outcome: 'info', status: 'settled',
    scopeToken,
    title: 'Trading balance updated',
    message: 'Phoenix confirmed an account balance change.',
  });
}

function reconcilePortfolio(
  previous: PhoenixPortfolioSnapshot | null,
  current: PhoenixPortfolioSnapshot,
  newTrades: readonly PhoenixTradeActivity[],
  scopeToken: InAppNotificationScopeToken | null,
): void {
  if (previous === null) return;
  const filledOrders = new Set(newTrades.filter((trade) => trade.orderId !== null).map(phoenixOrderKey));
  const currentOrders = new Set(current.orders.map(phoenixOrderKey));
  const previousOrders = new Set(previous.orders.map(phoenixOrderKey));

  for (const order of current.orders) {
    if (!previousOrders.has(phoenixOrderKey(order))) {
      publishOpenOrder(order, scopeToken);
    }
  }
  for (const order of previous.orders) {
    if (!currentOrders.has(phoenixOrderKey(order)) && !filledOrders.has(phoenixOrderKey(order))) {
      const correlation = orderCorrelations(order)[0];
      const localStatus = correlation === undefined
        ? null
        : readInAppNotificationStatus(correlation);
      publishInAppNotification({
        correlations: orderCorrelations(order),
        kind: 'trade',
        outcome: localStatus === 'submitted' || localStatus === 'cancelled' ? 'success' : 'info',
        scopeToken,
        status: localStatus === 'submitted' || localStatus === 'cancelled' ? 'cancelled' : 'confirmed',
        title: `${order.symbol} order ${localStatus === 'submitted' || localStatus === 'cancelled'
          ? 'cancelled'
          : 'closed'}`,
        message: localStatus === 'submitted' || localStatus === 'cancelled'
          ? 'Phoenix no longer reports the cancelled order as open.'
          : 'Phoenix no longer reports this order as open.',
      });
    }
  }

  const previousPositions = phoenixPositionFingerprint(previous);
  const currentPositions = phoenixPositionFingerprint(current);
  if (previousPositions !== currentPositions && newTrades.length === 0) {
    publishInAppNotification({
      correlations: [{ namespace: 'phoenix-trade', value: `position:${currentPositions}` }],
      kind: 'trade', outcome: 'info', status: 'confirmed', title: 'Position updated',
      scopeToken,
      message: 'Phoenix reported a position change. Review the current size and risk.',
    });
  }
}

function publishOpenOrder(
  order: PhoenixOpenOrder,
  scopeToken: InAppNotificationScopeToken | null,
): void {
  publishInAppNotification({
    correlations: orderCorrelations(order), kind: 'trade', outcome: 'info', status: 'accepted',
    scopeToken,
    title: `${order.symbol} order open`,
    message: 'Phoenix now reports this order in the open-order book.',
  });
}

function orderCorrelations(order: PhoenixOpenOrder): readonly InAppNotificationCorrelation[] {
  return [
    { namespace: 'phoenix-order', value: phoenixOrderKey(order) },
    ...(order.clientOrderId === null
      ? []
      : [{ namespace: 'phoenix-order' as const, value: order.clientOrderId }]),
  ];
}

function chronological<T extends { readonly createdAtMs: number }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => left.createdAtMs - right.createdAtMs);
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}
