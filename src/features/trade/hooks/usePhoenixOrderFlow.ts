import { useEffect, useRef, useState } from 'react';

import { AmountError, parseAmount } from '@/domain/money/amount';
import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { reviewPhoenixAccountSetup } from '@/features/trade/hooks/reviewPhoenixAccountSetup';
import { useInstantOrderPlan } from '@/features/trade/hooks/useInstantOrderPlan';
import type { usePhoenixTicketPortfolio } from '@/features/trade/hooks/usePhoenixTicketPortfolio';
import type { useTradeActionRecovery } from '@/features/trade/hooks/useTradeActionRecovery';
import { logTradeError } from '@/integrations/observability/tradeError';
import type {
  PhoenixMarket,
  PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  preparePhoenixOrder,
  PhoenixCombinedOrderLimitError,
  PhoenixCommandPendingError,
  PhoenixOrderValidationError,
  submitPhoenixOrder,
  previewFundedPhoenixOrder,
  validatePhoenixOrderDraft,
  type PhoenixMarginMode,
  type PhoenixOrderAction,
  type PhoenixOrderPlan,
  type PhoenixOrderSide,
  type PhoenixOrderSubmission,
  type PhoenixOrderType,
} from '@/integrations/perps/phoenix/phoenixOrder';
import { waitForPhoenixDepositCredit } from '@/integrations/perps/phoenix/phoenixDepositSettlement';
import { fetchFreshPhoenixPortfolio } from '@/integrations/perps/phoenix/phoenixPortfolio';
import {
  preparePhoenixTradeCollateral,
  submitTradeCollateralStep,
  TradeFundingRequirementError,
  type TradeCollateralStep,
  type TradeFundingRequirement,
} from '@/integrations/perps/tradeCollateral';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { showAppToast, toastReason } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

export type PhoenixOrderPhase =
  | 'idle'
  | 'preparing'
  | 'prepared'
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
 * It carries the plan by value because the plan it describes is gone: `submit` clears `plan` on the way
 * through, which is correct — a plan is a priced, signable intent and holding a stale one alive is how a
 * second signature ends up bound to the first one's quote. This is a receipt, not a plan.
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
 * `submit` is intentionally not returned. The only path to a signature is `confirm`, the review page's
 * action — and the review page is the confirmation: it shows the whole plan being signed, the order and
 * what it does to the account, and nothing is signed until the reader presses its button. There is no
 * second dialog after it. Keeping `submit` private means a future caller cannot reach signing without
 * that page, whatever it renders.
 *
 * Two invariants moved across unchanged and both matter:
 *
 * - `reset` aborts the in-flight request and drops any prepared plan. Every draft edit in the
 *   component calls it, so a plan can never outlive the inputs it was priced for.
 * - A prepared plan is handed to `submit` by value. The object confirmed is the object signed, and the
 *   lifecycle re-verifies the live price against it rather than against anything on screen.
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
  const [plan, setPlan] = useState<PhoenixOrderPlan | null>(null);
  const [preparation, setPreparation] = useState<TradeCollateralStep | null>(null);
  const [fundingRequirement, setFundingRequirement] = useState<TradeFundingRequirement | null>(null);
  const [placed, setPlaced] = useState<PhoenixOrderPlaced | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** An order is being signed or submitted. A ref, so it holds from the first tap, before any render. */
  const submitting = useRef(false);
  const account = session.mainWalletAddress;
  const instantPlan = useInstantOrderPlan({
    account,
    apiOrigin: input.venue.apiOrigin,
    market: input.market,
  });

  const reset = () => {
    controller.current?.abort();
    setPlan(null);
    setPreparation(null);
    setFundingRequirement(null);
    // A receipt belongs to the market and identity it was signed under. The ticket calls this on every
    // draft edit and on a market or wallet change, and a confirmation for the instrument the reader just
    // navigated away from would be describing an order they can no longer see.
    setPlaced(null);
    setPhase('idle');
  };

  useEffect(() => {
    if (input.recovery.checked && !input.recovery.pending && phase === 'indexing' && !submitting.current) setPhase('idle');
  }, [input.recovery.checked, input.recovery.pending, phase]);

  const abortPending = () => controller.current?.abort();

  const prepare = async () => {
    const { draft, market, snapshot, venue } = input;
    if (submitting.current) return;
    if (account === null || session.signer === null) {
      session.retryRestore();
      return;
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
      return;
    }

    // Priced on the device from reads already in hand, when they are current enough: review opens with the
    // order itself, confirmable at once. Anything more than pricing — a collateral transfer to build, a read
    // past its bound — falls through to the full path below, which reads everything afresh.
    {
      let instant: PhoenixOrderPlan | null = null;
      try {
        instant = instantPlan.build({
          draft,
          portfolio: input.portfolioState.portfolio,
          recoveryClear: input.recovery.checked && !input.recovery.pending,
          snapshot,
        });
      } catch (cause) {
        // The order builder's refusals are the same whichever path asks, so they are shown now rather
        // than after a round of network calls. Anything else, such as a stale price, is the full path's.
        if (cause instanceof AmountError || cause instanceof PhoenixOrderValidationError) {
          showAppToast({ outcome: 'error', message: toastReason(cause, 'Check the order.') });
          return;
        }
      }
      if (instant !== null) {
        controller.current?.abort();
        setPreparation(null);
        setFundingRequirement(null);
        setPlan(instant);
        setPhase('prepared');
        return;
      }
    }

    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    // What is on screen stays until something replaces it: from the form that is nothing, and from an
    // expired review it is that review, with its refresh in progress, rather than the page closing under
    // the reader and opening again. An expired plan cannot be confirmed, so keeping it shown is safe.
    setPhase('preparing');
    setFundingRequirement(null);
    try {
      const recoveryStatus = await input.recovery.reconcile(abort.signal);
      if (recoveryStatus === 'pending' || recoveryStatus === 'indexing') {
        throw new Error(recoveryStatus === 'indexing'
          ? 'Phoenix is crediting the previous deposit.'
          : 'A previous collateral transaction is still confirming.');
      }
      const collateralBaseUnits = draft.action === 'open'
        ? parseAmount(draft.collateral, 6).baseUnits
        : 0n;
      const latestPortfolio = await fetchFreshPhoenixPortfolio(
        venue.apiOrigin,
        account,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      input.portfolioState.update(latestPortfolio);
      if (!latestPortfolio.initialized) {
        const result = await reviewPhoenixAccountSetup({
          owner: account, apiOrigin: venue.apiOrigin, rpcUrl: venue.rpcUrl,
          signal: abort.signal, signer: session.signer, phoenixSigner: session.phoenixSigner,
        });
        if (abort.signal.aborted) return;
        if (result === 'pending') {
          input.recovery.setPending(true);
          showAppToast({ outcome: 'info', message: 'Phoenix setup confirming.' });
        }
        if (result === 'confirmed') {
          input.portfolioState.refresh();
          showAppToast({ outcome: 'success', message: 'Ready. Review your trade.' });
        }
        setPhase('idle');
        return;
      }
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
        portfolio: latestPortfolio,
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
      if (nextPlan.walletFunding !== undefined) {
        const rpc = { apiOrigin: venue.apiOrigin, rpcUrl: venue.rpcUrl, signal: abort.signal, signer: session.signer };
        try {
          await previewFundedPhoenixOrder({ ...rpc, account, feePayer: account, plan: nextPlan });
        } catch (cause) {
          if (!(cause instanceof PhoenixCombinedOrderLimitError)) throw cause;
          const step = await preparePhoenixTradeCollateral({ ...rpc,
            owner: account, feePayer: account, usdcMint: venue.usdcMint, marginMode: draft.marginMode,
            requiredBaseUnits: collateralBaseUnits + (draft.marginMode === 'cross' ? nextPlan.estimatedFeeBaseUnits : 0n),
          });
          if (abort.signal.aborted) return;
          if (step === null) throw new Error('Funding changed. Review again.');
          setPlan(null);
          setPreparation(step);
          setPhase('prepared');
          return;
        }
      }
      if (!abort.signal.aborted) {
        // The setting it has just read, kept so the next review can be priced without reading it again.
        instantPlan.remember(nextPlan.reviewedSetting);
        setPreparation(null);
        setPlan(nextPlan);
        setPhase('prepared');
      }
    } catch (cause) {
      if (!abort.signal.aborted) {
        if (cause instanceof TradeFundingRequirementError) {
          setFundingRequirement(cause.requirement);
        } else if (cause instanceof AmountError || cause instanceof PhoenixOrderValidationError) {
          showAppToast({ outcome: 'error', message: toastReason(cause, 'Check the order.') });
        } else {
          logTradeError('phoenix', 'preparation', cause);
          showAppToast({
            outcome: 'error',
            message: toastReason(cause, 'Preview failed. Try again.'),
          });
        }
        setPhase('idle');
      }
    }
  };

  const submitPreparation = async () => {
    if (preparation === null || account === null || preparation.plan.owner !== account || session.signer === null || submitting.current) return;
    submitting.current = true;
    const scopeToken = captureInAppNotificationScope();
    const abort = new AbortController();
    controller.current = abort;
    setPhase('submitting');
    try {
      const result = await submitTradeCollateralStep({
        owner: account,
        rpcUrl: input.venue.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
        step: preparation,
        publicSigner: session.phoenixSigner,
      });
      if (result.status !== 'confirmed') {
        input.recovery.setPending(true);
        setPreparation(null);
        setPhase('indexing');
        publishInAppNotification({
          kind: 'funding',
          outcome: 'info',
          title: 'Collateral submitted',
          message: 'Waiting for Solana and Phoenix. Do not submit it again.',
          scopeToken,
        });
        return;
      }

      // Solana confirmation does not mean the venue API has indexed the credit. Keep the durable
      // collateral record and the non-actionable ticket state until a forced account read proves the
      // exact balance increase; the shared store updates every mounted and future ticket together.
      setPreparation(null);
      setPhase('indexing');
      const settlement = await waitForPhoenixDepositCredit({
        account,
        apiOrigin: input.venue.apiOrigin,
        rpcUrl: input.venue.rpcUrl,
        signal: abort.signal,
        signer: session.signer,
      });
      if (settlement.status !== 'credited') {
        input.recovery.setPending(true);
        publishInAppNotification({
          kind: 'funding',
          outcome: 'info',
          title: 'Crediting collateral',
          message: 'The transfer confirmed. Trading balance is still syncing.',
          scopeToken,
        });
        return;
      }

      input.recovery.setPending(false);
      if (settlement.snapshot !== null) input.portfolioState.update(settlement.snapshot);
      setPhase('idle');
      setFundingRequirement(null);
      publishInAppNotification({
        kind: 'funding',
        outcome: 'success',
        title: 'Trading collateral ready',
        message: 'USDC is available for trading.',
        scopeToken,
      });
    } catch (cause) {
      if (!abort.signal.aborted) {
        logTradeError('phoenix', 'submission', cause);
        setPhase('idle');
        publishInAppNotification({
          kind: 'funding',
          outcome: 'error',
          title: 'Collateral not confirmed',
          message: cause instanceof Error ? cause.message : 'Review the collateral step.',
          scopeToken,
        });
      }
    } finally {
      submitting.current = false;
    }
  };

  const submit = async (confirmed: PhoenixOrderPlan) => {
    if (account === null || session.signer === null) return;
    // Single flight, held synchronously. The button disables itself once `phase` renders as submitting,
    // but a second tap can arrive before that render, and with no dialog in between it would reach here.
    if (submitting.current) return;
    submitting.current = true;
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    setPhase('submitting');
    try {
      const result = await submitPhoenixOrder({
        account,
        apiOrigin: input.venue.apiOrigin,
        intentStartedAtMs: performance.now(),
        feePayer: account,
        publicSigner: session.phoenixSigner,
        plan: confirmed,
        signal: abort.signal,
        signer: session.signer,
      });
      if (abort.signal.aborted) return;
      setPlan(null);
      setPhase('idle');
      // Only for a status that is actually good news. A rejection and a cancellation both come back
      // through this branch rather than as a thrown error — the request succeeded, the order did not —
      // and a green tick over either would be the screen telling the reader something untrue. Those two
      // are already reported honestly by the notification below, which reads `rejected` as an error.
      if (result.orderStatus !== 'rejected' && result.orderStatus !== 'cancelled') {
        setPlaced({ orderId: result.orderId, orderStatus: result.orderStatus, plan: confirmed });
      }
      input.portfolioState.refresh();
      // The order may have applied its own leverage or margin mode, so the setting in hand is re-read.
      instantPlan.refreshSetting();
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: confirmed.clientOrderId }],
        ...orderSubmissionNotification(confirmed, input.market.baseAsset, result.orderStatus),
        scopeToken,
      });
    } catch (cause) {
      if (abort.signal.aborted) return;
      if (!(cause instanceof PhoenixCommandPendingError)) {
        logTradeError('phoenix', 'submission', cause);
      }
      setPlan(null);
      setPhase('idle');
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: confirmed.clientOrderId }],
        kind: 'trade',
        outcome: cause instanceof PhoenixCommandPendingError ? 'info' : 'error',
        status: cause instanceof PhoenixCommandPendingError ? 'submitted' : 'failed',
        title: cause instanceof PhoenixCommandPendingError
          ? 'Order status pending'
          : 'Order needs review',
        message: cause instanceof Error
          ? cause.message
          : `${input.market.baseAsset} order needs review.`,
        scopeToken,
      });
    } finally {
      submitting.current = false;
    }
  };

  /** Signs and submits the plan the review page is showing, once. */
  const confirm = () => {
    if (plan === null) return;
    void submit(plan);
  };

  return {
    abortPending,
    confirm,
    /** Clears the receipt. Called when the confirmation has finished leaving, not when it starts. */
    dismissPlaced: () => setPlaced(null),
    fundingRequirement,
    phase,
    placed,
    plan,
    prepare,
    preparation,
    reset,
    submitPreparation,
  };
}
