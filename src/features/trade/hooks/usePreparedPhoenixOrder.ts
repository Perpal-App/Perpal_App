import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { parseAmount } from '@/domain/money/amount';
import { quotePhoenixActivation, type PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';
import { phoenixRetryDelay } from '@/integrations/perps/phoenix/phoenixApi';
import { isPhoenixPriceCurrent, type PhoenixMarket, type PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import {
  isPhoenixPreparedOrderCurrent, preparePhoenixOrder, preparePhoenixOrderExecution, validatePhoenixOrderDraft,
  type PhoenixPreparedOrder,
} from '@/integrations/perps/phoenix/phoenixOrder';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { supportsPhoenixOneTap } from '@/integrations/perps/phoenix/phoenixPositionAuthority';
import { PhoenixInsufficientSolError, PhoenixOrderValidationError } from '@/integrations/perps/phoenix/phoenixOrderValidation';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import type { PhoenixOrderDraft, PhoenixOrderVenue } from './usePhoenixOrderFlow';

type Input = {
  readonly account: string | null;
  readonly delegate: string | null;
  readonly draft: PhoenixOrderDraft;
  readonly enabled: boolean;
  readonly market: PhoenixMarket;
  readonly portfolio: PhoenixPortfolioSnapshot | null;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly signer: GatewayRequestSigner | null;
  readonly venue: PhoenixOrderVenue;
  readonly walletSolLamports: bigint | null;
};

/** Keep at most one unsigned order and one in-flight build for the current ticket. */
export function usePreparedPhoenixOrder(input: Input) {
  const latest = useRef(input);
  const build = useRef<AbortController | null>(null);
  const refreshSoon = useRef<(() => void) | null>(null);
  const [retry, setRetry] = useState(0);
  const [quote, setQuote] = useState<{
    readonly key: string;
    readonly execution: PhoenixPreparedOrder | null;
    readonly error: string | null;
  } | null>(null);
  const activation = useRef<{ owner: string; quote: PhoenixActivationQuote; expiresAtMs: number } | null>(null);
  const position = input.portfolio?.positions.find((row) => row.symbol === input.market.venueRef);
  const key = JSON.stringify([input.account, input.delegate, input.venue.apiOrigin, input.venue.rpcUrl, input.market.venueRef, input.draft,
    position?.side, position?.amount, position?.subaccountIndex, position?.positionSequenceNumber]);
  const initialized = input.portfolio?.initialized;
  const hasCollateral = input.draft.collateral.length > 0;
  const markFresh = isPhoenixPriceCurrent(input.snapshot) && input.snapshot.venueRef === input.market.venueRef;
  const current = quote?.key === key ? quote : null;
  const candidate = current?.execution ?? null;
  const prepared = candidate !== null && isPhoenixPreparedOrderCurrent(candidate, input.snapshot) ? candidate : null;
  useLayoutEffect(() => { latest.current = input; }, [input]);

  useEffect(() => {
    const { account, signer, venue } = latest.current;
    if (!input.enabled || initialized !== false || account === null || signer === null) return;
    const abort = new AbortController();
    void quotePhoenixActivation({ ...venue, owner: account, signer, signal: abort.signal }).then((quote) => {
      if (!abort.signal.aborted) activation.current = { owner: account, quote, expiresAtMs: Date.now() + 15_000 };
    }).catch(() => undefined);
    return () => { abort.abort(); activation.current = null; };
  }, [input.account, input.enabled, input.signer, input.venue.apiOrigin, input.venue.rpcUrl, initialized]);

  useEffect(() => {
    if (!input.enabled || !initialized || !hasCollateral || !markFresh || input.signer === null || input.account === null) return;
    const abort = new AbortController();
    build.current = abort;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    let running = false;
    let startedAtMs = 0;
    const schedule = (delayMs: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void warm(), delayMs);
    };
    const warm = async () => {
      if (abort.signal.aborted || running) return;
      const { account, draft, market, portfolio, signer, snapshot, venue } = latest.current;
      if (account === null || signer === null || portfolio === null || !portfolio.initialized) return;
      try {
        validatePhoenixOrderDraft({
          ...draft, market, orderPrice: draft.limitPrice, snapshot,
          stopLossPrice: draft.stopLoss, takeProfitPrice: draft.takeProfit,
        });
      } catch (cause) {
        if (!abort.signal.aborted) {
          setQuote({ key, execution: null,
            error: cause instanceof PhoenixOrderValidationError ? cause.message : 'Check the trade details.' });
          if (draft.collateral.length > 0) timer = setTimeout(() => void warm(), 4_000);
        }
        return;
      }
      running = true;
      startedAtMs = performance.now();
      try {
        const rpc = { ...venue, account, feePayer: account, signer, signal: abort.signal };
        const plan = await preparePhoenixOrder({
          ...draft, ...rpc, market, portfolio, snapshot, orderPrice: draft.limitPrice,
          collateralBaseUnits: parseAmount(draft.collateral, 6).baseUnits,
          leverage: Number(draft.leverage), walletFundingAddress: account,
          transactionQuote: rpc, readMarketMark: () => latest.current.snapshot,
          ...(draft.tpSlEnabled ? { stopLossPrice: draft.stopLoss, takeProfitPrice: draft.takeProfit } : {}),
        });
        const delegate = latest.current.delegate;
        const execution = await preparePhoenixOrderExecution({
          ...rpc, plan, readMarketMark: () => latest.current.snapshot,
          ...(delegate !== null && supportsPhoenixOneTap(plan) ? { feePayer: delegate, positionAuthority: delegate } : {}),
          ...(Date.now() - portfolio.fetchedAtMs < 4_000 ? { portfolio } : {}),
        });
        if (!abort.signal.aborted) {
          failures = 0;
          setQuote({ key, execution, error: null });
          timer = setTimeout(() => void warm(), Math.max(500, execution.validUntilMs - Date.now() - 2_000));
        }
      } catch (cause) {
        if (!abort.signal.aborted) {
          setQuote({ key, execution: null, error: cause instanceof PhoenixOrderValidationError
            ? cause.message : 'Price unavailable. Retrying…' });
          if (!(cause instanceof PhoenixInsufficientSolError)) {
            timer = setTimeout(() => void warm(), phoenixRetryDelay(cause, ++failures, 4_000, 30_000));
          }
        }
      } finally {
        running = false;
      }
    };
    refreshSoon.current = () => {
      if (!running && !abort.signal.aborted && failures === 0) {
        schedule(Math.max(0, 500 - (performance.now() - startedAtMs)));
      }
    };
    schedule(220);
    return () => {
      abort.abort();
      if (build.current === abort) {
        build.current = null;
        refreshSoon.current = null;
      }
      clearTimeout(timer);
    };
  }, [key, hasCollateral, input.enabled, input.signer, initialized, input.walletSolLamports, markFresh, retry]);

  useEffect(() => {
    if (markFresh && candidate !== null && prepared === null) refreshSoon.current?.();
  }, [markFresh, candidate, prepared]);

  return {
    prepared,
    error: markFresh ? current?.error ?? null : null,
    consume() {
      build.current?.abort();
      setQuote(null);
    },
    refresh() {
      setRetry((current) => current + 1);
    },
    refreshStaleQuote() {
      refreshSoon.current?.();
    },
    activationQuote() {
      const candidate = activation.current;
      return candidate !== null && candidate.owner === input.account && Date.now() < candidate.expiresAtMs
        ? candidate.quote : null;
    },
  };
}
