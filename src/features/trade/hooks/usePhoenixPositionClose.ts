import { openConfirm } from '@/components/ui/ConfirmQuestion';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import { readAppConfig } from '@/config/appConfig';
import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { readPhoenixVenueSnapshot } from '@/features/trade/hooks/usePhoenixMarkets';
import { logTradeError } from '@/integrations/observability/tradeError';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import {
  fetchPhoenixMarket, fetchPhoenixPrice, isPhoenixPriceCurrent, selectCurrentPhoenixSnapshot,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  PhoenixCommandPendingError,
  preparePhoenixOrder,
  preparePhoenixOrderExecution,
  submitPhoenixOrder,
  type PhoenixOrderPlan,
} from '@/integrations/perps/phoenix/phoenixOrder';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { readPhoenixPortfolioSnapshot, refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { phoenixTraderRevision } from '@/integrations/perps/phoenix/phoenixTraderLive';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { closeLeavesAccountFlat, returnFundsAfterClose, returnRowValue } from '@/features/trade/hooks/returnAfterClose';
import { fetchPhoenixWithdrawalTerms } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** How long the withdrawal fee shown on the close confirm stays good for the automatic return. */
const RETURN_REVIEW_MS = 60_000;
/** Sizes are compared at the venue's ten places. */
const SIZE_DECIMALS = 10;

export function positionKey(position: PhoenixPosition): string {
  return `${position.subaccountIndex}:${position.symbol}:${position.side}`;
}

type ChartCloseQuote = { readonly markPrice: string; readonly publishedAtMs: number };

/** Reprices the same displayed position and submits a full reduce-only close after approval. */
export function usePhoenixPositionClose(input: {
  readonly apiOrigin: string;
  readonly assetOrigin: string;
  readonly legacy?: boolean;
  /** After any close attempt ends, for a screen that keeps its own account read beside the shared one. */
  readonly onSettled?: () => void;
}) {
  const session = useTradingSession();
  const { apiOrigin, legacy, onSettled } = input;
  const [closing, setClosing] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const returnQuote = useRef<{ owner: string; origin: string; fee: bigint; atMs: number } | null>(null);
  const config = readAppConfig();
  const rpcUrl = config.ok ? config.value.api.rpcUrl : '';
  const mainOwner = session.status === 'ready' && !legacy ? session.mainWalletAddress : null;
  const requestSigner = session.signer;

  useFocusEffect(useCallback(() => {
    if (mainOwner === null || requestSigner === null || !apiOrigin || !rpcUrl) return undefined;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const terms = await fetchPhoenixWithdrawalTerms(apiOrigin, { rpcUrl, signer: requestSigner, signal: abort.signal });
        if (!abort.signal.aborted) {
          returnQuote.current = terms.queued ? null
            : { owner: mainOwner, origin: apiOrigin, fee: terms.feeBaseUnits, atMs: Date.now() };
        }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void refresh().catch(() => undefined), RETURN_REVIEW_MS - 15_000);
      }
    };
    void refresh().catch(() => undefined);
    return () => { abort.abort(); clearTimeout(timer); returnQuote.current = null; };
  }, [apiOrigin, mainOwner, requestSigner, rpcUrl]));

  useEffect(() => {
    setClosing(null);
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [apiOrigin, legacy, session.address, session.mainWalletAddress]);

  const close = useCallback(async (shown: PhoenixPosition, chartQuote?: ChartCloseQuote) => {
    const account = session.status === 'ready' ? (legacy ? session.address : session.mainWalletAddress) : null;
    const signer = session.signer;
    const feePayer = session.mainWalletAddress;
    if (account === null || feePayer === null || signer === null || controller.current !== null) return;
    const tappedAtMs = performance.now();
    setClosing(positionKey(shown));
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    let plan: PhoenixOrderPlan | null = null;
    // The loader toast while the close signs and lands; a no-op until it is shown.
    let stopClosing: () => void = () => {};
    let baseAsset = shown.symbol;
    const config = readAppConfig();
    let returnApproval: { fee: bigint; expiresAtMs: number } | null = null;
    const startReturn = (closeOrderId: string, closeSignature?: string) => {
      if (returnApproval === null || !config.ok || abort.signal.aborted || captureInAppNotificationScope() !== scopeToken) return;
      returnFundsAfterClose({
        account, apiOrigin, closeOrderId, mint: config.value.perps.usdcMint,
        publicSigner: session.phoenixSigner, reviewedFeeBaseUnits: returnApproval.fee,
        reviewedUntilMs: returnApproval.expiresAtMs, rpcUrl: config.value.api.rpcUrl, signer,
        ...(closeSignature === undefined ? {} : { closeSignature }),
      });
    };

    // From the position's own card, the question opens on the tap with what the card shows, and the
    // close is priced behind it: the fee and the mark fill in and Close lights up when the quote lands.
    // The reader never waits for the dialog. (From the chart, the close goes at the chart's quote.)
    const question = chartQuote === undefined ? openConfirm({
      title: `Close ${shown.side} ${shown.symbol}${shown.marginMode === 'isolated' ? ` · Position ${shown.subaccountIndex}` : ''}`,
      rows: [
        { label: 'Size', value: `${shown.amount} ${shown.symbol}` },
        { label: 'Mark price', value: null },
        { label: 'Trading fee', value: null },
      ],
      confirm: { label: 'Close', enabled: false },
      busy: true,
      tone: 'negative',
    }, abort.signal) : null;
    void question?.answer.then((approved) => {
      if (!approved && controller.current === abort) {
        controller.current = null;
        abort.abort();
        setClosing(null);
      }
    });
    try {
      const prepared = await prepareClose({ account, apiOrigin, position: shown, signal: abort.signal });
      if (abort.signal.aborted) return;
      if (prepared === null) {
        showAppToast({ outcome: 'info', message: `${shown.symbol} is already closed.` });
        return;
      }
      baseAsset = prepared.baseAsset;
      if (!closesWhatWasShown(prepared.plan, shown)) {
        showAppToast({
          outcome: 'info',
          message: `${baseAsset} changed. Nothing sent.`,
        });
        return;
      }

      const { snapshot, refreshedPortfolio } = prepared;
      const terms = returnQuote.current;
      const returnFee = !legacy && config.ok && terms?.owner === account && terms.origin === apiOrigin &&
        Date.now() - terms.atMs < RETURN_REVIEW_MS && closeLeavesAccountFlat(prepared.portfolio, shown, positionKey)
        ? terms.fee : null;
      const readMarketMark = () => selectCurrentPhoenixSnapshot(shown.symbol, readCloseMark(apiOrigin, shown.symbol), snapshot) ?? snapshot;
      const execution = chartQuote === undefined && !legacy && config.ok && phoenixTraderRevision(apiOrigin, account) !== null
        ? preparePhoenixOrderExecution({
            account, apiOrigin, feePayer, plan: prepared.plan, readMarketMark, signal: abort.signal, signer,
            ...(refreshedPortfolio === undefined ? {} : { portfolio: refreshedPortfolio }),
          }) : null;
      void execution?.catch(() => undefined);
      logTradeTiming({ action: 'close', provider: 'phoenix', intentStartedAtMs: tappedAtMs, traceId: prepared.plan.traceId },
        'prepare_order', tappedAtMs, 'ok');

      if (chartQuote === undefined) {
        if (question === null) return;
        question.update({
          rows: [
            { label: 'Size', value: `${prepared.plan.amount} ${baseAsset}` },
            { label: 'Mark price', value: `$${prepared.plan.markPrice}` },
            { label: 'Trading fee', value: `${formatAmount(amountFromBaseUnits(prepared.plan.estimatedFeeBaseUnits, 6))} USDC` },
            ...(returnFee === null ? [] : [
              { label: 'Amount', value: 'All free USDC', section: 'Back to wallet' },
              { label: 'Fee', value: returnRowValue(returnFee), section: 'Back to wallet' },
              { label: 'Network fee', value: `Up to ${PHOENIX_NETWORK_FEE_CAP_TEXT}`, section: 'Back to wallet' },
            ]),
          ],
          // One short word; the return is spelled out in its own section above, and still runs after.
          confirm: { label: 'Close', enabled: true },
          busy: false,
        });
        const approved = await question.answer;
        if (!approved || abort.signal.aborted) return;
        plan = prepared.plan;
        if (returnFee !== null) returnApproval = { fee: returnFee, expiresAtMs: Date.now() + RETURN_REVIEW_MS };
      } else {
        const expiresAtMs = Math.min(prepared.plan.expiresAtMs, chartQuote.publishedAtMs + 30_000);
        if (Date.now() >= expiresAtMs) throw new Error('The chart quote expired. Review the close again.');
        plan = { ...prepared.plan, markPrice: chartQuote.markPrice, expiresAtMs };
      }
      const intentStartedAtMs = chartQuote === undefined ? performance.now() : tappedAtMs;
      stopClosing = showAppProgressToast(`Closing ${shown.side} ${baseAsset}…`);
      const transaction = await execution;
      if (abort.signal.aborted) return;
      const result = await submitPhoenixOrder({
        account,
        apiOrigin,
        intentStartedAtMs,
        feePayer,
        publicSigner: legacy ? session.feePayerSigner : session.phoenixSigner,
        signal: abort.signal,
        plan: transaction?.plan ?? plan,
        portfolio: refreshedPortfolio,
        prepared: transaction ?? undefined,
        readMarketMark,
        signer,
      });
      stopClosing();
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: plan.clientOrderId }],
        ...orderSubmissionNotification(plan, baseAsset, result.orderStatus),
        scopeToken,
      });
      if (result.orderStatus === 'submitted' || result.orderStatus === 'accepted') startReturn(plan.clientOrderId, result.orderId);
    } catch (cause) {
      stopClosing();
      if (abort.signal.aborted) return;
      if (plan === null) {
        // Nothing was sent: the close could not be priced.
        logTradeError('phoenix', 'preparation', cause);
        showAppToast({
          outcome: 'error',
          message: toastReason(cause, `Couldn’t close ${baseAsset}.`),
        });
        return;
      }
      const pending = cause instanceof PhoenixCommandPendingError;
      if (pending) startReturn(plan.clientOrderId);
      if (!pending) logTradeError('phoenix', 'submission', cause);
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: plan.clientOrderId }],
        kind: 'trade',
        message: cause instanceof Error ? cause.message : `${baseAsset} position was not closed.`,
        outcome: pending ? 'info' : 'error',
        scopeToken,
        status: pending ? 'submitted' : 'failed',
        title: pending ? 'Close status pending' : 'Position not closed',
        toast: pending ? 'Close confirming…' : `${baseAsset} not closed`,
      });
    } finally {
      // Whatever ended it (already closed, changed, a failed quote), the question does not outlive it.
      question?.dismiss();
      if (controller.current === abort) {
        controller.current = null;
        setClosing(null);
        if (!abort.signal.aborted && plan !== null) onSettled?.();
      }
      abort.abort();
    }
  }, [apiOrigin, legacy, onSettled, session]);

  return {
    close: (position: PhoenixPosition, quote?: ChartCloseQuote) => void close(position, quote),
    /** The key of the position being closed, from `positionKey`, or `null`. */
    closing,
  };
}

/**
 * One screen's close control. A screen with more than one way to close a position — a card and the
 * chart — shares one, so the one-at-a-time guard and the busy state cover all of them.
 */
export type PositionCloser = ReturnType<typeof usePhoenixPositionClose>;

/**
 * The plan closes exactly what the reader was shown: the same market and side, reduce-only, at market, for
 * the size on the card. A position that grew, shrank or flipped since it was drawn fails this.
 */
function closesWhatWasShown(plan: PhoenixOrderPlan, shown: PhoenixPosition): boolean {
  try {
    return plan.action === 'close' &&
      plan.reduceOnly &&
      plan.orderType === 'market' &&
      plan.symbol === shown.symbol &&
      plan.side === shown.side &&
      (plan.isolated?.subaccountIndex ?? 0) === shown.subaccountIndex &&
      plan.positionSequenceNumber === shown.positionSequenceNumber &&
      parseAmount(plan.amount, SIZE_DECIMALS).baseUnits === absolute(parseAmount(shown.amount, SIZE_DECIMALS).baseUnits);
  } catch {
    return false;
  }
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/**
 * The close as the order builder prices it now, or `null` when the venue no longer reports the position.
 * Recent display data can price the confirmation. The execution builder verifies it separately.
 */
async function prepareClose(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly position: PhoenixPosition;
  readonly signal: AbortSignal;
}) {
  const { account, apiOrigin, position, signal } = input;
  const venue = readPhoenixVenueSnapshot(apiOrigin);
  const stored = readPhoenixPortfolioSnapshot(apiOrigin, account);
  const current = stored.status === 'ready' && stored.data !== null &&
    Date.now() - stored.data.fetchedAtMs < 5_000 && stored.data.positions.some((row) =>
      positionKey(row) === positionKey(position) && row.positionSequenceNumber === position.positionSequenceNumber)
    ? stored.data : null;
  const cachedMarket = venue.status === 'ready' ? venue.markets.find((row) => row.venueRef === position.symbol) : undefined;
  const [market, snapshot, portfolio] = await Promise.all([
    cachedMarket ?? fetchPhoenixMarket(apiOrigin, position.symbol, signal),
    readCloseMark(apiOrigin, position.symbol) ?? fetchPhoenixPrice(apiOrigin, position.symbol, signal),
    current ?? refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true, signal }),
  ]);
  if (signal.aborted) return null;
  const openPosition = portfolio.positions.find(
    (candidate) => candidate.symbol === position.symbol && candidate.side === position.side &&
      candidate.subaccountIndex === position.subaccountIndex,
  );
  if (openPosition === undefined) return null;

  const plan = await preparePhoenixOrder({
    account,
    action: 'close',
    apiOrigin,
    collateralBaseUnits: 0n,
    leverage: 1,
    marginMode: openPosition.marginMode,
    market,
    orderPrice: undefined,
    orderType: 'market',
    portfolio,
    positionSubaccountIndex: openPosition.subaccountIndex,
    side: position.side,
    signal,
    snapshot,
    triggerPrice: undefined,
  });
  return { baseAsset: market.baseAsset, plan, portfolio, snapshot, refreshedPortfolio: current === null ? portfolio : undefined };
}

function readCloseMark(apiOrigin: string, symbol: string): PhoenixMarketSnapshot | null {
  const mark = readPhoenixVenueSnapshot(apiOrigin).snapshots.find((row) => row.venueRef === symbol);
  return mark !== undefined && isPhoenixPriceCurrent(mark) && Date.now() - mark.pricePublishedAtMs < 8_000 ? mark : null;
}

