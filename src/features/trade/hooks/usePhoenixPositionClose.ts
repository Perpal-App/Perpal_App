import { openConfirm } from '@/components/ui/ConfirmQuestion';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import { readAppConfig } from '@/config/appConfig';
import { supportsPhoenixOneTap } from '@/integrations/perps/phoenix/phoenixPositionAuthority';
import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import {
  freezePosition, keepFrozenUntilSettled, readClosingPosition, samePosition, subscribeToClosingPositions,
} from '@/features/trade/hooks/phoenixCloseDisplay';
import type { LivePositionFacts } from '@/features/trade/hooks/useLivePositions';
import { readPhoenixVenueSnapshot } from '@/features/trade/hooks/usePhoenixMarkets';
import { logTradeError } from '@/integrations/observability/tradeError';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import { isPhoenixRateLimited } from '@/integrations/perps/phoenix/phoenixApi';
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
import { fetchPhoenixExecutionBook } from '@/integrations/perps/phoenix/phoenixPublicMarket';
import {
  readPhoenixPortfolioSnapshot, refreshPhoenixPortfolioSnapshot,
} from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { phoenixTraderRevision } from '@/integrations/perps/phoenix/phoenixTraderLive';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** Sizes are compared at the venue's ten places. */
const SIZE_DECIMALS = 10;

export { positionKey } from './phoenixCloseDisplay';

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
  const account = session.status === 'ready' ? (legacy ? session.address : session.mainWalletAddress) : null;
  const scope = account === null ? null : `${apiOrigin}\u0000${account}`;
  const readClosing = useCallback(() => readClosingPosition(scope), [scope]);
  const closing = useSyncExternalStore(subscribeToClosingPositions, readClosing, readClosing);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, [scope, session.mainWalletAddress]);

  const close = useCallback(async (shown: PhoenixPosition, facts: LivePositionFacts, chartQuote?: ChartCloseQuote) => {
    const signer = legacy ? session.previousWalletSigner : session.signer;
    const ownerPayer = session.mainWalletAddress;
    if (account === null || scope === null || ownerPayer === null || signer === null ||
        session.phoenixOneTap?.managing === true ||
        controller.current !== null || readClosingPosition(scope) !== null) return;
    const tappedAtMs = performance.now();
    const release = freezePosition(scope, { position: shown, facts });
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    let plan: PhoenixOrderPlan | null = null;
    let trackingSettlement = false;
    const trackSettlement = (clientOrderId: string) => {
      trackingSettlement = true;
      keepFrozenUntilSettled({ account, apiOrigin, clientOrderId, position: shown, release, scopeToken });
    };
    let intentStartedAtMs = tappedAtMs;
    // The loader toast while the close signs and lands; a no-op until it is shown.
    let stopClosing: () => void = () => {};
    let baseAsset = shown.symbol;
    const config = readAppConfig();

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
        release();
      }
    });
    try {
      const prepared = await retryCloseRead(
        () => prepareClose({ account, apiOrigin, position: shown, signal: abort.signal, chartQuote }),
        abort.signal, chartQuote === undefined ? Infinity : chartQuote.publishedAtMs + 30_000,
      );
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

      const { snapshot, portfolio } = prepared;
      const oneTap = legacy ? null : session.phoenixOneTap;
      const delegate = supportsPhoenixOneTap(prepared.plan) ? oneTap?.delegate ?? null : null;
      const feePayer = delegate ?? ownerPayer;
      const authority = delegate === null ? {} : { positionAuthority: delegate };
      const publicSigner = delegate !== null && oneTap != null ? () => oneTap.orderSigner(delegate)
        : legacy ? session.feePayerSigner : session.phoenixSigner;
      const readMarketMark = () => selectCurrentPhoenixSnapshot(shown.symbol, readCloseMark(apiOrigin, shown.symbol), snapshot) ?? snapshot;
      const execution = !legacy && config.ok && phoenixTraderRevision(apiOrigin, account) !== null
        ? retryCloseRead(() => preparePhoenixOrderExecution({
            account, apiOrigin, feePayer, ...authority, plan: prepared.plan, readMarketMark, signal: abort.signal, signer,
            portfolio,
          }), abort.signal, prepared.plan.expiresAtMs) : null;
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
          ],
          confirm: { label: 'Close', enabled: true },
          busy: false,
        });
        const approved = await question.answer;
        if (!approved || abort.signal.aborted) return;
      }
      plan = prepared.plan;
      if (chartQuote === undefined) intentStartedAtMs = performance.now();
      stopClosing = showAppProgressToast(`Closing ${shown.side} ${baseAsset}…`);
      const transaction = await execution;
      if (abort.signal.aborted) return;
      const result = await submitPhoenixOrder({
        account,
        apiOrigin,
        intentStartedAtMs,
        feePayer,
        publicSigner,
        ...authority,
        signal: abort.signal,
        plan: transaction?.plan ?? plan,
        portfolio,
        prepared: transaction ?? undefined,
        readMarketMark,
        signer,
      });
      stopClosing();
      publishInAppNotification({
        correlations: [
          { namespace: 'phoenix-order', value: plan.clientOrderId },
          { namespace: 'solana-transaction', value: result.orderId },
        ],
        ...orderSubmissionNotification(plan, baseAsset, result.orderStatus),
        scopeToken,
      });
      if (!abort.signal.aborted && result.orderStatus !== 'rejected' && result.orderStatus !== 'cancelled') {
        trackSettlement(plan.clientOrderId);
      }
    } catch (cause) {
      stopClosing();
      const pending = cause instanceof PhoenixCommandPendingError;
      if (pending && plan !== null) {
        publishInAppNotification({
          ...orderSubmissionNotification(plan, baseAsset, 'submitted'),
          correlations: [{ namespace: 'phoenix-order', value: plan.clientOrderId }],
          message: 'Checking the close on Solana.',
          scopeToken,
          title: 'Close status pending',
          toast: 'Close confirming…',
        });
        if (!abort.signal.aborted && !trackingSettlement) trackSettlement(plan.clientOrderId);
        return;
      }
      if (abort.signal.aborted) return;
      if (plan === null) {
        // Nothing was sent: the close could not be priced.
        logTradeError('phoenix', 'preparation', cause, performance.now() - tappedAtMs);
        showAppToast({
          outcome: 'error',
          message: toastReason(cause, `Couldn’t close ${baseAsset}.`),
        });
        return;
      }
      logTradeError('phoenix', 'submission', cause, performance.now() - intentStartedAtMs);
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: plan.clientOrderId }],
        kind: 'trade',
        message: cause instanceof Error ? cause.message : `${baseAsset} position was not closed.`,
        outcome: 'error',
        scopeToken,
        status: 'failed',
        title: 'Position not closed',
        toast: `${baseAsset} not closed`,
      });
    } finally {
      // Whatever ended it (already closed, changed, a failed quote), the question does not outlive it.
      question?.dismiss();
      if (!trackingSettlement) release();
      if (controller.current === abort) {
        controller.current = null;
        if (!abort.signal.aborted && plan !== null) onSettled?.();
      }
      abort.abort();
    }
  }, [account, apiOrigin, legacy, onSettled, scope, session]);

  return {
    close: (position: PhoenixPosition, facts: LivePositionFacts, quote?: ChartCloseQuote) => void close(position, facts, quote),
    closing,
    frozen: (position: PhoenixPosition) => closing !== null && samePosition(closing.position, position) ? closing : null,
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
  readonly chartQuote: ChartCloseQuote | undefined;
}) {
  const { account, apiOrigin, position, signal, chartQuote } = input;
  const chartDeadline = chartQuote === undefined ? Infinity : chartQuote.publishedAtMs + 30_000;
  if (Date.now() >= chartDeadline) throw new Error('The chart quote expired. Review the close again.');
  const venue = readPhoenixVenueSnapshot(apiOrigin);
  const stored = readPhoenixPortfolioSnapshot(apiOrigin, account);
  const current = stored.status === 'ready' && stored.data !== null &&
    Date.now() - stored.data.fetchedAtMs < 5_000 && stored.data.positions.some((row) => samePosition(row, position))
    ? stored.data : null;
  const cachedMarket = venue.status === 'ready' && venue.catalogStatus === 'ready'
    ? venue.markets.find((row) => row.venueRef === position.symbol)
    : undefined;
  const mark = readCloseMark(apiOrigin, position.symbol);
  const [market, snapshot, portfolio, orderBook] = await Promise.all([
    cachedMarket ?? fetchPhoenixMarket(apiOrigin, position.symbol, signal),
    mark !== null && Date.now() - mark.pricePublishedAtMs < 5_000
      ? mark : fetchPhoenixPrice(apiOrigin, position.symbol, signal),
    current ?? refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true, signal }),
    fetchPhoenixExecutionBook(apiOrigin, position.symbol, signal),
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
    ...(chartQuote === undefined ? {} : { closeReferencePrice: chartQuote.markPrice }),
    collateralBaseUnits: 0n,
    leverage: 1,
    marginMode: openPosition.marginMode,
    market,
    orderBook,
    orderPrice: undefined,
    orderType: 'market',
    portfolio,
    positionSubaccountIndex: openPosition.subaccountIndex,
    side: position.side,
    signal,
    snapshot,
    triggerPrice: undefined,
  });
  const expiresAtMs = Math.min(plan.expiresAtMs, chartDeadline);
  if (Date.now() >= expiresAtMs) throw new Error('The close quote expired. Review the close again.');
  return { baseAsset: market.baseAsset, plan: { ...plan, expiresAtMs }, snapshot, portfolio };
}

function readCloseMark(apiOrigin: string, symbol: string): PhoenixMarketSnapshot | null {
  const mark = readPhoenixVenueSnapshot(apiOrigin).snapshots.find((row) => row.venueRef === symbol);
  return mark !== undefined && isPhoenixPriceCurrent(mark) ? mark : null;
}

/** A single short provider cooldown applies only to read-only work, before any wallet request. */
async function retryCloseRead<T>(read: () => Promise<T>, signal: AbortSignal, expiresAtMs: number): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    if (!isPhoenixRateLimited(cause) || signal.aborted) throw cause;
    const delay = Math.max(750, (cause.retryAfterSeconds ?? 1) * 1_000);
    if (!Number.isFinite(delay) || delay > 8_000 || Date.now() + delay + 2_000 >= expiresAtMs) throw cause;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, delay);
      signal.addEventListener('abort', done, { once: true });
      if (signal.aborted) done();
    });
    if (signal.aborted || Date.now() >= expiresAtMs) throw cause;
    return read();
  }
}

