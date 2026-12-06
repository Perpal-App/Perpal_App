import { PHOENIX_NETWORK_FEE_CAP_TEXT } from '@/integrations/perps/phoenix/phoenixTransactions';
import { Alert } from 'react-native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import { orderSubmissionNotification } from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { logTradeError } from '@/integrations/observability/tradeError';
import { fetchPhoenixMarket, fetchPhoenixPrice } from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  PhoenixCommandPendingError,
  preparePhoenixOrder,
  submitPhoenixOrder,
  type PhoenixOrderPlan,
} from '@/integrations/perps/phoenix/phoenixOrder';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import {
  captureInAppNotificationScope,
  publishInAppNotification,
} from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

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
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const close = useCallback(async (shown: PhoenixPosition, chartQuote?: ChartCloseQuote) => {
    const account = session.status === 'ready' ? (legacy ? session.address : session.mainWalletAddress) : null;
    const signer = session.signer;
    const feePayer = session.mainWalletAddress;
    if (account === null || feePayer === null || signer === null || inFlight.current) return;
    inFlight.current = true;
    setClosing(positionKey(shown));
    const abort = new AbortController();
    controller.current = abort;
    const scopeToken = captureInAppNotificationScope();
    let plan: PhoenixOrderPlan | null = null;
    // The loader toast while the close signs and lands; a no-op until it is shown.
    let stopClosing: () => void = () => {};
    let baseAsset = shown.symbol;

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

      if (chartQuote === undefined) {
        const approved = await reviewClose(prepared.plan, baseAsset, abort.signal);
        if (!approved || abort.signal.aborted) return;
        plan = prepared.plan;
      } else {
        const expiresAtMs = Math.min(prepared.plan.expiresAtMs, chartQuote.publishedAtMs + 30_000);
        if (Date.now() >= expiresAtMs) throw new Error('The chart quote expired. Review the close again.');
        plan = { ...prepared.plan, markPrice: chartQuote.markPrice, expiresAtMs };
      }
      stopClosing = showAppProgressToast(`Closing ${baseAsset}…`);
      const result = await submitPhoenixOrder({
        account,
        apiOrigin,
        intentStartedAtMs: performance.now(),
        feePayer,
        publicSigner: legacy ? session.feePayerSigner : session.phoenixSigner,
        signal: abort.signal,
        plan,
        signer,
      });
      stopClosing();
      publishInAppNotification({
        correlations: [{ namespace: 'phoenix-order', value: plan.clientOrderId }],
        ...orderSubmissionNotification(plan, baseAsset, result.orderStatus),
        scopeToken,
      });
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
      inFlight.current = false;
      if (!abort.signal.aborted) {
        setClosing(null);
        void refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true }).catch(() => undefined);
        onSettled?.();
      }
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
 * Market and account are read afresh, together, for any market — the position need not be on the screen's.
 */
async function prepareClose(input: {
  readonly account: string;
  readonly apiOrigin: string;
  readonly position: PhoenixPosition;
  readonly signal: AbortSignal;
}): Promise<{ readonly baseAsset: string; readonly plan: PhoenixOrderPlan } | null> {
  const { account, apiOrigin, position, signal } = input;
  const [market, snapshot, portfolio] = await Promise.all([
    fetchPhoenixMarket(apiOrigin, position.symbol, signal),
    fetchPhoenixPrice(apiOrigin, position.symbol, signal),
    refreshPhoenixPortfolioSnapshot({ account, apiOrigin, forceNetwork: true, signal }),
  ]);
  const current = portfolio.positions.find(
    (candidate) => candidate.symbol === position.symbol && candidate.side === position.side &&
      candidate.subaccountIndex === position.subaccountIndex,
  );
  if (current === undefined) return null;

  const plan = await preparePhoenixOrder({
    account,
    action: 'close',
    apiOrigin,
    collateralBaseUnits: 0n,
    leverage: 1,
    marginMode: current.marginMode,
    market,
    orderPrice: undefined,
    orderType: 'market',
    portfolio,
    positionSubaccountIndex: current.subaccountIndex,
    side: position.side,
    signal,
    snapshot,
    triggerPrice: undefined,
  });
  return { baseAsset: market.baseAsset, plan };
}

function reviewClose(plan: PhoenixOrderPlan, asset: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const abort = () => done(false);
    const done = (approved: boolean) => {
      signal.removeEventListener('abort', abort);
      resolve(approved);
    };
    signal.addEventListener('abort', abort, { once: true });
    Alert.alert(
      `Close ${plan.side} ${asset} position?`,
      `${plan.amount} ${asset} at mark $${plan.markPrice}\n` +
      `${plan.slippagePercent}% slippage limit\n` +
      `Estimated trading fee ${formatAmount(amountFromBaseUnits(plan.estimatedFeeBaseUnits, 6))} USDC\n` +
      `Network fee up to ${PHOENIX_NETWORK_FEE_CAP_TEXT}.` +
      (plan.isolated === null ? '' : '\nReleased collateral goes back to your trading balance.'),
      [
        { text: 'Keep position', style: 'cancel', onPress: () => done(false) },
        { text: 'Confirm and sign', onPress: () => done(true) },
      ],
      { cancelable: true, onDismiss: abort },
    );
  });
}
