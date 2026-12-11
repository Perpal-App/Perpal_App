import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { reviewPhoenixActivation } from '@/features/trade/components/orderTicket/phoenixActivationReview';
import { usePreparedPhoenixOrder } from '@/features/trade/hooks/usePreparedPhoenixOrder';
import type { usePhoenixTicketPortfolio } from '@/features/trade/hooks/usePhoenixTicketPortfolio';
import type { useTradeActionRecovery } from '@/features/trade/hooks/useTradeActionRecovery';
import { logTradeError } from '@/integrations/observability/tradeError';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import type { PhoenixMarket, PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import { quotePhoenixActivation, submitPhoenixActivation } from '@/integrations/perps/phoenix/phoenixActivation';
import { isPhoenixRateLimited } from '@/integrations/perps/phoenix/phoenixApi';
import {
  isPhoenixPreparedOrderCurrent,
  PhoenixCommandPendingError,
  submitPhoenixOrder,
  type PhoenixOrderAction,
  type PhoenixOrderPlan,
  type PhoenixOrderSide,
  type PhoenixOrderSubmission,
  type PhoenixOrderType,
  type PhoenixPreparedOrder,
} from '@/integrations/perps/phoenix/phoenixOrder';
import { fetchFreshPhoenixPortfolio } from '@/integrations/perps/phoenix/phoenixPortfolio';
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
 * The ticket displays a prepared quote, and the Buy or Sell tap approves that exact quote. An
 * unactivated wallet sees the separate Phoenix activation cost before it can trade.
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
  readonly onOrderSubmitted: () => void;
  readonly portfolioState: ReturnType<typeof usePhoenixTicketPortfolio>;
  readonly recovery: ReturnType<typeof useTradeActionRecovery>;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly venue: PhoenixOrderVenue;
  readonly walletSolLamports: bigint | null;
}) {
  const session = useTradingSession();
  const [phase, setPhase] = useState<PhoenixOrderPhase>('idle');
  const [placed, setPlaced] = useState<PhoenixOrderPlaced | null>(null);
  const activation = useRef<{ owner: string; confirmed: boolean } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const placing = useRef(false);
  const submittedDraft = useRef(false);
  const latestMark = useRef(input.snapshot);
  useLayoutEffect(() => {
    latestMark.current = input.snapshot;
  }, [input.snapshot]);
  const readMarketMark = () => latestMark.current;
  const account = session.mainWalletAddress;
  const warm = usePreparedPhoenixOrder({
    ...input, account,
    delegate: session.phoenixOneTap?.delegate ?? null,
    enabled: phase === 'idle' && !submittedDraft.current && placed === null && !input.recovery.pending &&
      session.phoenixOneTap?.managing !== true,
    portfolio: input.portfolioState.portfolio,
    signer: session.signer,
  });

  const reset = () => {
    controller.current?.abort();
    submittedDraft.current = false;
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

  const activate = async () => {
    if (account === null || session.signer === null) return;
    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    const { apiOrigin, rpcUrl } = input.venue;
    setPhase('preparing');
    try {
      const recovery = await input.recovery.reconcile(abort.signal);
      if (abort.signal.aborted) return;
      if (recovery === 'pending' || recovery === 'indexing') {
        setPhase('indexing');
        return;
      }
      const pending = activation.current?.owner === account ? activation.current : null;
      if (pending !== null && recovery === 'confirmed') pending.confirmed = true;
      const portfolio = pending?.confirmed
        ? await waitForActivatedPortfolio(apiOrigin, account, abort.signal)
        : await fetchFreshPhoenixPortfolio(apiOrigin, account, abort.signal);
      if (abort.signal.aborted) return;
      if (portfolio.initialized) {
        input.portfolioState.update(portfolio);
        return;
      }
      const request = { apiOrigin, rpcUrl, owner: account, signer: session.signer, signal: abort.signal };
      const quote = warm.activationQuote() ?? await quotePhoenixActivation(request);
      if (!await reviewPhoenixActivation(quote, abort.signal)) return;
      const stopActivating = showAppProgressToast('Activating Phoenix…');
      try {
        const status = await submitPhoenixActivation({ ...request, reviewed: quote, publicSigner: session.phoenixSigner });
        if (abort.signal.aborted) return;
        activation.current = { owner: account, confirmed: status === 'confirmed' };
        if (status === 'submitted') {
          setPhase('indexing');
          input.recovery.setPending(true);
          showAppToast({ outcome: 'info', message: 'Activation confirming…' });
        } else {
          showAppToast({ outcome: 'success', message: 'Phoenix activated' });
          refreshPortfolio();
        }
      } finally {
        stopActivating();
      }
    } catch (cause) {
      if (!abort.signal.aborted) {
        logTradeError('phoenix', 'preparation', cause);
        showAppToast({
          outcome: 'error',
          message: isPhoenixRateLimited(cause) ? PHOENIX_BUSY : toastReason(cause, 'Phoenix setup failed.'),
        });
      }
    }
  };

  const submit = async (prepared: PhoenixPreparedOrder, intentStartedAtMs: number) => {
    if (account === null || session.signer === null) return;
    const delegate = prepared.payer !== account ? prepared.payer : null;
    const oneTap = session.phoenixOneTap;
    if (delegate !== null && oneTap?.delegate !== delegate) {
      showAppToast({ outcome: 'info', message: 'One-tap access changed.' });
      return;
    }
    const confirmed = prepared.plan;
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    const startedAt = performance.now();
    setPhase('submitting');
    // The loader toast covers signing and landing; the notification below replaces it with the result.
    const stopPlacing = showAppProgressToast(confirmed.positionChange === null
      ? `Opening ${confirmed.side} ${input.market.baseAsset}…` : `Updating ${input.market.baseAsset}…`);
    abort.signal.addEventListener('abort', stopPlacing, { once: true });
    try {
      const result = await submitPhoenixOrder({
        account,
        apiOrigin: input.venue.apiOrigin,
        intentStartedAtMs,
        feePayer: prepared.payer,
        publicSigner: delegate === null || oneTap == null ? session.phoenixSigner : () => oneTap.orderSigner(delegate),
        ...(delegate === null ? {} : { positionAuthority: delegate }),
        plan: confirmed,
        prepared,
        readMarketMark,
        signal: abort.signal,
        signer: session.signer,
      });
      stopPlacing();
      publishInAppNotification({
        correlations: [
          { namespace: 'phoenix-order', value: confirmed.clientOrderId },
          { namespace: 'solana-transaction', value: result.orderId },
        ],
        ...orderSubmissionNotification(confirmed, input.market.baseAsset, result.orderStatus),
        scopeToken,
      });
      if (abort.signal.aborted) return;
      if (result.orderStatus !== 'rejected' && result.orderStatus !== 'cancelled') {
        submittedDraft.current = true;
        input.onOrderSubmitted();
      }
      if (result.orderStatus === 'submitted') {
        input.recovery.setPending(true);
        setPhase('indexing');
      } else {
        if (!submittedDraft.current) warm.refresh();
        setPhase('idle');
      }
      // Only for a status that is actually good news. A rejection and a cancellation both come back
      // through this branch rather than as a thrown error — the request succeeded, the order did not —
      // and a green tick over either would be the screen telling the reader something untrue. Those two
      // are already reported honestly by the notification below, which reads `rejected` as an error.
      if (result.orderStatus !== 'submitted' && result.orderStatus !== 'rejected' && result.orderStatus !== 'cancelled') {
        setPlaced({ orderId: result.orderId, orderStatus: result.orderStatus, plan: confirmed });
      }
      if (result.orderStatus !== 'submitted') input.portfolioState.refresh();
    } catch (cause) {
      stopPlacing();
      const pending = cause instanceof PhoenixCommandPendingError;
      if (pending) {
        publishInAppNotification({
          ...orderSubmissionNotification(confirmed, input.market.baseAsset, 'submitted'),
          correlations: [{ namespace: 'phoenix-order', value: confirmed.clientOrderId }],
          message: 'Checking the order on Solana.',
          scopeToken,
          title: 'Order status pending',
          toast: 'Order confirming…',
        });
      }
      if (abort.signal.aborted) return;
      if (pending) {
        submittedDraft.current = true;
        input.onOrderSubmitted();
        input.recovery.setPending(true);
        setPhase('indexing');
        return;
      }
      logTradeError('phoenix', 'submission', cause, performance.now() - startedAt);
      const rateLimited = isPhoenixRateLimited(cause);
      warm.refresh();
      setPhase('idle');
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: confirmed.clientOrderId }],
        kind: 'trade',
        outcome: 'error',
        status: 'failed',
        title: 'Order failed',
        toast: rateLimited ? PHOENIX_BUSY : 'Order failed',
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
    if (placing.current || submittedDraft.current || session.phoenixOneTap?.managing === true) return;
    placing.current = true;
    const placedAtMs = performance.now();
    try {
      if (input.portfolioState.portfolio?.initialized === false) {
        await activate();
        return;
      }
      const prepared = warm.prepared;
      if (prepared === null || !isPhoenixPreparedOrderCurrent(prepared, readMarketMark())) {
        warm.refreshStaleQuote();
        showAppToast({ outcome: 'info', message: 'Refreshing trade quote…' });
        return;
      }
      const { plan } = prepared;
      logTradeTiming({ action: plan.action, intentStartedAtMs: placedAtMs, provider: 'phoenix', traceId: plan.traceId },
        'prepare_order', placedAtMs, 'ok');
      warm.consume();
      await submit(prepared, placedAtMs);
    } finally {
      placing.current = false;
      setPhase((current) => current === 'indexing' ? current : 'idle');
    }
  };

  return {
    abortPending,
    /** Clears the receipt. Called when the confirmation has finished leaving, not when it starts. */
    dismissPlaced: () => setPlaced(null),
    quote: warm.prepared?.plan ?? null,
    quoteError: warm.error,
    phase,
    place,
    placed,
    reset,
  };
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
