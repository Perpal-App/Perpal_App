import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { AmountError, parseAmount } from '@/domain/money/amount';
import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import {
  reviewPhoenixOrder, reviewPhoenixActivation,
} from '@/features/trade/components/orderTicket/phoenixFirstTradeReview';
import { buildInstantPhoenixOrderPlan } from '@/features/trade/buildInstantOrderPlan';
import { phoenixOpeningBlock } from '@/integrations/perps/phoenix/phoenixIsolatedMargin';
import { usePreparedPhoenixOrder } from '@/features/trade/hooks/usePreparedPhoenixOrder';
import type { usePhoenixTicketPortfolio } from '@/features/trade/hooks/usePhoenixTicketPortfolio';
import type { useTradeActionRecovery } from '@/features/trade/hooks/useTradeActionRecovery';
import { logTradeError } from '@/integrations/observability/tradeError';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import type { PhoenixMarket, PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import { quotePhoenixActivation, submitPhoenixActivation } from '@/integrations/perps/phoenix/phoenixActivation';
import { isPhoenixRateLimited } from '@/integrations/perps/phoenix/phoenixApi';
import {
  preparePhoenixOrder,
  PhoenixCommandPendingError,
  PhoenixOrderValidationError,
  submitPhoenixOrder,
  preparePhoenixOrderExecution,
  validatePhoenixOrderDraft,
  type PhoenixMarginMode,
  type PhoenixOrderAction,
  type PhoenixOrderPlan,
  type PhoenixOrderSide,
  type PhoenixOrderSubmission,
  type PhoenixOrderType,
  type PhoenixPreparedOrder,
} from '@/integrations/perps/phoenix/phoenixOrder';
import { fetchFreshPhoenixPortfolio, type PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const PHOENIX_BUSY = 'Phoenix busy. Try shortly.';

export type PhoenixOrderPhase =
  | 'idle'
  | 'preparing'
  | 'submitting'
  | 'indexing';

/**
 * An order the venue has taken, kept only long enough to tell the reader about it.
 *
 * Deliberately not a `phase`. The phases describe work in progress, and this describes work that is
 * finished — the machine is back at `idle` the moment it is set, so the ticket is free to price another
 * order while the confirmation is still on screen. Folding it into the union would have meant a state
 * the form had to treat as busy when it is not.
 *
 * It carries the plan by value because nothing else holds it: a plan is a priced, signable intent that
 * lives only for the one signature it was built for, and holding a stale one alive is how a second
 * signature ends up bound to the first one's quote. This is a receipt, not a plan.
 */
export type PhoenixOrderPlaced = {
  readonly orderId: string;
  readonly orderStatus: PhoenixOrderSubmission['orderStatus'];
  readonly plan: PhoenixOrderPlan;
};

/**
 * Everything the reader typed, as one value.
 *
 * Wider than today's ticket, which only builds opening market orders: `marketOrderDraft` in
 * `useOrderTicketDraft` fixes the action, the order type and the limit and trigger prices, and fills in
 * the rest from what the reader set. The shape stays general because the order builder behind it is,
 * and a single named shape is what lets `prepare` stay a readable list of validations.
 */
export type PhoenixOrderDraft = {
  readonly action: PhoenixOrderAction;
  readonly collateral: string;
  readonly leverage: string;
  readonly limitPrice: string;
  readonly marginMode: PhoenixMarginMode;
  readonly orderType: PhoenixOrderType;
  readonly side: PhoenixOrderSide;
  readonly stopLoss: string;
  readonly takeProfit: string;
  readonly tpSlEnabled: boolean;
  readonly triggerPrice: string;
};

/** The venue coordinates the flow needs, which are build configuration rather than user input. */
export type PhoenixOrderVenue = {
  readonly apiOrigin: string;
  readonly centralState: string;
  readonly programId: string;
  readonly rpcUrl: string;
  readonly usdcMint: string;
  readonly vault: string;
};

/**
 * Everything between a filled-in ticket and a submitted order.
 *
 * Split out of `PhoenixOrderTicket`, which had reached the file-size ceiling with the form and the
 * flow in one place. The seam is deliberate rather than convenient: the component owns what the reader
 * typed, and this owns what is done with it. Nothing in here renders, and nothing in the component
 * awaits.
 *
 * The ticket action validates and prices the draft. An unactivated wallet sees its separate
 * activation cost first, then explicitly approves a freshly priced order.
 *
 * Invariants:
 *
 * - `reset` aborts the in-flight request. Every draft edit in the component calls it, so a plan being
 *   priced for old inputs is dropped before it can be signed.
 * - The plan is handed to `submit` by value. The object priced is the object signed, and the lifecycle
 *   re-verifies the decoded transaction and the live price against it rather than against the screen.
 */
export function usePhoenixOrderFlow(input: {
  readonly draft: PhoenixOrderDraft;
  readonly market: PhoenixMarket;
  readonly portfolioState: ReturnType<typeof usePhoenixTicketPortfolio>;
  readonly recovery: ReturnType<typeof useTradeActionRecovery>;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly venue: PhoenixOrderVenue;
}) {
  const session = useTradingSession();
  const [phase, setPhase] = useState<PhoenixOrderPhase>('idle');
  const [placed, setPlaced] = useState<PhoenixOrderPlaced | null>(null);
  const [firstOrderOwner, setFirstOrderOwner] = useState<string | null>(null);
  const activationConfirmedOwner = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const placing = useRef(false);
  const latestMark = useRef(input.snapshot);
  useLayoutEffect(() => {
    latestMark.current = input.snapshot;
  }, [input.snapshot]);
  const readMarketMark = () => latestMark.current;
  const account = session.mainWalletAddress;
  const awaitingFirstOrder = account !== null && account === firstOrderOwner;
  const activationRequested = !awaitingFirstOrder && input.portfolioState.portfolio?.initialized === false;
  const reviewRequested = awaitingFirstOrder || activationRequested;
  const warm = usePreparedPhoenixOrder({
    ...input, account,
    enabled: (phase === 'idle' || phase === 'indexing') && placed === null &&
      input.recovery.checked && !input.recovery.pending &&
      phoenixOpeningBlock(input.portfolioState.portfolio, input.market.venueRef) === null,
    portfolio: input.portfolioState.portfolio,
    signer: session.signer,
  });

  const reset = () => {
    controller.current?.abort();
    // A receipt belongs to the market and identity it was signed under. The ticket calls this on every
    // draft edit and on a market or wallet change, and a confirmation for the instrument the reader just
    // navigated away from would be describing an order they can no longer see.
    setPlaced(null);
    setPhase('idle');
  };

  const refreshPortfolio = input.portfolioState.refresh;
  useEffect(() => {
    if (input.recovery.checked && !input.recovery.pending && phase === 'indexing' && !placing.current) {
      refreshPortfolio();
      setPhase('idle');
    }
  }, [input.recovery.checked, input.recovery.pending, phase, refreshPortfolio]);

  const abortPending = () => controller.current?.abort();

  /** Validates and prices the draft. Returns the plan to sign, or `null` when it was refused or superseded. */
  const price = async (): Promise<{
    readonly plan: PhoenixOrderPlan;
    readonly portfolio?: PhoenixPortfolioSnapshot;
    readonly prepared?: PhoenixPreparedOrder;
    readonly reviewSignal?: AbortSignal;
  } | null> => {
    const { draft, market, venue } = input;
    let snapshot = input.snapshot;
    if (account === null || session.signer === null) {
      session.retryRestore();
      return null;
    }
    try {
      validatePhoenixOrderDraft({
          action: draft.action,
          collateral: draft.collateral,
          leverage: draft.leverage,
          market,
          orderPrice: draft.limitPrice,
          orderType: draft.orderType,
          side: draft.side,
          snapshot,
          stopLossPrice: draft.stopLoss,
          takeProfitPrice: draft.takeProfit,
          tpSlEnabled: draft.tpSlEnabled,
          triggerPrice: draft.triggerPrice,
      });
    } catch (cause) {
      showAppToast({
        outcome: 'error',
        message: toastReason(cause, 'Check the order.'),
      });
      return null;
    }

    const prepared = warm.takeOrder();
    if (prepared !== null) {
      const abort = new AbortController();
      controller.current?.abort();
      controller.current = abort;
      const reviewSignal = reviewRequested || requiresRentReview(prepared.plan) ? abort.signal : undefined;
      return { plan: prepared.plan, prepared, ...(reviewSignal === undefined ? {} : { reviewSignal }) };
    }

    // Priced on the device from reads already in hand, when they are current enough, so the order goes at
    // once. Anything more than pricing — a collateral transfer to build, a read past its bound — falls
    // through to the full path below, which reads everything afresh.
    if (!reviewRequested) {
      let instant: PhoenixOrderPlan | null = null;
      try {
        instant = buildInstantPhoenixOrderPlan({
          account,
          draft,
          market,
          portfolio: input.portfolioState.portfolio,
          recoveryClear: input.recovery.checked && !input.recovery.pending,
          snapshot,
        });
      } catch (cause) {
        // The order builder's refusals are the same whichever path asks, so they are shown now rather
        // than after a round of network calls. Anything else, such as a stale price, is the full path's.
        if (cause instanceof AmountError || cause instanceof PhoenixOrderValidationError) {
          showAppToast({ outcome: 'error', message: toastReason(cause, 'Check the order.') });
          return null;
        }
      }
      if (instant !== null) {
        controller.current?.abort();
        const portfolio = input.portfolioState.portfolio;
        return { plan: instant, ...(portfolio === null ? {} : { portfolio }) };
      }
    }

    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    setPhase('preparing');
    const startedAt = performance.now();
    const stopPreparing = showAppProgressToast('Preparing order…');
    abort.signal.addEventListener('abort', stopPreparing, { once: true });
    try {
      const cached = input.portfolioState.portfolio;
      const useCached = !reviewRequested && cached?.initialized && Date.now() - cached.fetchedAtMs < 5_000;
      const readPortfolio = () => fetchFreshPhoenixPortfolio(venue.apiOrigin, account, abort.signal);
      const startingPortfolio = useCached ? Promise.resolve(cached) : readPortfolio();
      void startingPortfolio.catch(() => undefined);
      const recoveryStatus = await input.recovery.reconcile(abort.signal);
      if (recoveryStatus === 'pending' || recoveryStatus === 'indexing') {
        throw new Error(recoveryStatus === 'indexing'
          ? 'Phoenix is crediting the previous deposit.'
          : 'A previous collateral transaction is still confirming.');
      }
      if (awaitingFirstOrder && recoveryStatus === 'confirmed') activationConfirmedOwner.current = account;
      const collateralBaseUnits = draft.action === 'open'
        ? parseAmount(draft.collateral, 6).baseUnits
        : 0n;
      let portfolio = recoveryStatus === 'confirmed' ? await readPortfolio() : await startingPortfolio;
      if (abort.signal.aborted) return null;
      if (activationRequested && portfolio.initialized) {
        input.portfolioState.update(portfolio);
        setFirstOrderOwner(account);
        return null;
      }
      const rpc = { apiOrigin: venue.apiOrigin, rpcUrl: venue.rpcUrl, signal: abort.signal, signer: session.signer };
      if (!portfolio.initialized) {
        if (draft.action !== 'open') throw new Error('Phoenix account unavailable.');
        if (activationConfirmedOwner.current !== account) {
          const activationInput = { ...rpc, owner: account };
          const quote = warm.activationQuote() ?? await quotePhoenixActivation(activationInput);
          stopPreparing();
          if (!await reviewPhoenixActivation(quote, abort.signal)) return null;
          // A loader toast for as long as the activation is signing and landing, then one line saying
          // how it went. A failure is reported by the catch below, once the loader is gone.
          const stopActivating = showAppProgressToast('Activating Phoenix…');
          let status: Awaited<ReturnType<typeof submitPhoenixActivation>>;
          try {
            status = await submitPhoenixActivation({
              ...activationInput, reviewed: quote, publicSigner: session.phoenixSigner,
            });
          } finally {
            stopActivating();
          }
          if (abort.signal.aborted) return null;
          showAppToast(status === 'submitted'
            ? { outcome: 'info', message: 'Activation confirming…' }
            : { outcome: 'success', message: 'Phoenix activated' });
          setFirstOrderOwner(account);
          if (status === 'submitted') {
            input.recovery.setPending(true);
            setPhase('indexing');
            return null;
          }
          activationConfirmedOwner.current = account;
          refreshPortfolio();
          return null;
        }
        portfolio = await waitForActivatedPortfolio(venue.apiOrigin, account, abort.signal);
      }
      if (portfolio !== cached) input.portfolioState.update(portfolio);
      if (reviewRequested) snapshot = readMarketMark();
      const nextPlan = await preparePhoenixOrder({
        account,
        action: draft.action,
        apiOrigin: venue.apiOrigin,
        collateralBaseUnits,
        leverage: draft.action === 'open' ? Number(draft.leverage) : 1,
        marginMode: draft.marginMode,
        market,
        orderPrice: draft.limitPrice,
        orderType: draft.orderType,
        portfolio,
        side: draft.side,
        snapshot,
        signal: abort.signal,
        walletFundingAddress: account,
        transactionQuote: { feePayer: account, rpcUrl: venue.rpcUrl, signer: session.signer, usdcMint: venue.usdcMint },
        ...(draft.tpSlEnabled
          ? { stopLossPrice: draft.stopLoss, takeProfitPrice: draft.takeProfit }
          : {}),
        triggerPrice: draft.triggerPrice,
      });
      let execution: PhoenixPreparedOrder | undefined;
      const needsReview = reviewRequested || requiresRentReview(nextPlan);
      if (nextPlan.walletFunding !== undefined || needsReview) {
        execution = await preparePhoenixOrderExecution({
          ...rpc, account, feePayer: account, plan: nextPlan, portfolio, readMarketMark,
        });
      }
      if (abort.signal.aborted) return null;
      return { plan: execution?.plan ?? nextPlan, portfolio, ...(execution === undefined ? {} : { prepared: execution }),
        ...(needsReview ? { reviewSignal: abort.signal } : {}) };
    } catch (cause) {
      if (!abort.signal.aborted) {
        if (cause instanceof AmountError || cause instanceof PhoenixOrderValidationError) {
          showAppToast({ outcome: 'error', message: toastReason(cause, 'Check the order.') });
        } else {
          logTradeError('phoenix', 'preparation', cause, performance.now() - startedAt);
          showAppToast({
            outcome: 'error',
            message: isPhoenixRateLimited(cause) ? PHOENIX_BUSY : toastReason(cause, 'Order failed. Try again.'),
          });
        }
        setPhase('idle');
      }
      return null;
    } finally {
      abort.signal.removeEventListener('abort', stopPreparing);
      stopPreparing();
    }
  };

  const submit = async (confirmed: PhoenixOrderPlan, intentStartedAtMs: number, prepared?: PhoenixPreparedOrder,
    portfolio?: PhoenixPortfolioSnapshot) => {
    if (account === null || session.signer === null) return;
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    const startedAt = performance.now();
    setPhase('submitting');
    // The loader toast covers signing and landing; the notification below replaces it with the result.
    const stopPlacing = showAppProgressToast(`Opening ${confirmed.side} ${input.market.baseAsset}…`);
    abort.signal.addEventListener('abort', stopPlacing, { once: true });
    try {
      const result = await submitPhoenixOrder({
        account,
        apiOrigin: input.venue.apiOrigin,
        intentStartedAtMs,
        feePayer: account,
        publicSigner: session.phoenixSigner,
        plan: confirmed,
        portfolio,
        prepared,
        readMarketMark,
        signal: abort.signal,
        signer: session.signer,
      });
      stopPlacing();
      if (abort.signal.aborted) return;
      setPhase('idle');
      setFirstOrderOwner(null);
      // Only for a status that is actually good news. A rejection and a cancellation both come back
      // through this branch rather than as a thrown error — the request succeeded, the order did not —
      // and a green tick over either would be the screen telling the reader something untrue. Those two
      // are already reported honestly by the notification below, which reads `rejected` as an error.
      if (result.orderStatus !== 'submitted' && result.orderStatus !== 'rejected' && result.orderStatus !== 'cancelled') {
        setPlaced({ orderId: result.orderId, orderStatus: result.orderStatus, plan: confirmed });
      }
      if (result.orderStatus !== 'submitted') input.portfolioState.refresh();
      publishInAppNotification({
        correlations: [
          { namespace: 'phoenix-order', value: confirmed.clientOrderId },
          { namespace: 'solana-transaction', value: result.orderId },
        ],
        ...orderSubmissionNotification(confirmed, input.market.baseAsset, result.orderStatus),
        scopeToken,
      });
    } catch (cause) {
      stopPlacing();
      if (abort.signal.aborted) return;
      if (!(cause instanceof PhoenixCommandPendingError)) {
        logTradeError('phoenix', 'submission', cause, performance.now() - startedAt);
      }
      const pending = cause instanceof PhoenixCommandPendingError;
      const rateLimited = isPhoenixRateLimited(cause);
      setPhase('idle');
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: confirmed.clientOrderId }],
        kind: 'trade',
        outcome: pending ? 'info' : 'error',
        status: pending ? 'submitted' : 'failed',
        title: pending ? 'Order status pending' : 'Order failed',
        toast: pending ? 'Order confirming…' : rateLimited ? PHOENIX_BUSY : 'Order failed',
        message: rateLimited ? PHOENIX_BUSY : cause instanceof Error
          ? cause.message
          : `${input.market.baseAsset} order failed.`,
        scopeToken,
      });
    } finally {
      abort.signal.removeEventListener('abort', stopPlacing);
    }
  };

  const place = async () => {
    if (placing.current) return;
    placing.current = true;
    const placedAtMs = performance.now();
    try {
      const result = await price();
      if (result === null) return;
      const { plan, reviewSignal } = result;
      logTradeTiming({ action: plan.action, intentStartedAtMs: placedAtMs, provider: 'phoenix', traceId: plan.traceId },
        'prepare_order', placedAtMs, 'ok');
      if (reviewSignal !== undefined) {
        if (!await reviewPhoenixOrder(plan, input.market.baseAsset, reviewSignal)) return;
        if (reviewSignal.aborted) return;
        if (Date.now() >= plan.expiresAtMs) {
          showAppToast({ outcome: 'error', message: 'Quote expired. Review again.' });
          return;
        }
      }
      await submit(plan, reviewSignal === undefined ? placedAtMs : performance.now(), result.prepared, result.portfolio);
    } finally {
      placing.current = false;
      setPhase((current) => current === 'indexing' ? current : 'idle');
    }
  };

  return {
    abortPending,
    /** Clears the receipt. Called when the confirmation has finished leaving, not when it starts. */
    dismissPlaced: () => setPlaced(null),
    awaitingFirstOrder,
    phase,
    place,
    placed,
    reset,
  };
}

function requiresRentReview(plan: PhoenixOrderPlan): boolean {
  return plan.isolated?.needsRegistration === true || (plan.walletFunding?.rentLamports ?? 0n) > 0n;
}

async function waitForActivatedPortfolio(apiOrigin: string, account: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 4 && !signal.aborted; attempt += 1) {
    try {
      const portfolio = await fetchFreshPhoenixPortfolio(apiOrigin, account, signal);
      if (portfolio.initialized) return portfolio;
    } catch {
      if (attempt === 3) break;
    }
    if (attempt < 3 && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error('Phoenix is syncing activation.');
}
