import { memo, useEffect, useState } from 'react';
import { formatPerpPrice } from '@/domain/money/amount';
import {
  CHART_RANGES,
  formatChartPrice,
  type ChartMode,
  type ChartRange,
} from '@/features/trade/components/chart/chartSeries';
import { MarketPriceChart } from '@/features/trade/components/chart/MarketPriceChart';
import { useLiveMarkPrice } from '@/features/trade/hooks/useLiveMarkPrice';
import {
  prefetchPhoenixMarketHistory,
  usePhoenixMarketHistory,
} from '@/features/trade/hooks/usePhoenixMarketHistory';
import {
  isPhoenixPriceCurrent,
  isPhoenixPriceTimestampCurrent,
  type PhoenixMarket,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';

/**
 * The chart and everything only it needs: the chosen range and type, the candles, the live stream,
 * and the background prefetch of the other ranges.
 *
 * Kept in its own subtree on purpose. A range tap, a type tap, and the once-a-second live mark
 * re-render this and the chart alone; when they lived in the workspace, each one also re-rendered the
 * account panel and the order book under it, and that render landing on the transition's first
 * frames is what made switching ranges stutter.
 */
export const MarketChartSection = memo(function MarketChartSection({
  apiOrigin,
  market,
  snapshot,
}: {
  readonly apiOrigin: string;
  readonly market: PhoenixMarket;
  readonly snapshot: PhoenixMarketSnapshot | null;
}) {
  const [range, setRange] = useState<ChartRange>('1D');
  const [mode, setMode] = useState<ChartMode>('line');
  const timeframe = CHART_RANGES.find((option) => option.id === range)?.timeframe ?? '15m';
  const streamed = useLiveMarkPrice(apiOrigin, market.venueRef);
  const history = usePhoenixMarketHistory(apiOrigin, market.venueRef, timeframe, true);

  const now = Date.now();
  const polled = snapshot !== null && isPhoenixPriceCurrent(snapshot, now) ? snapshot : null;
  const streamIsNewest = isPhoenixPriceTimestampCurrent(streamed.publishedAtMs, now) &&
    (polled === null || streamed.publishedAtMs >= polled.pricePublishedAtMs);
  const live = streamIsNewest && streamed.price !== null
    ? { value: streamed.price, text: formatChartPrice(streamed.price), at: streamed.publishedAtMs }
    : polled === null ? null : {
      value: Number(polled.price.baseUnits) / 10 ** polled.price.decimals,
      text: formatPerpPrice(polled.price),
      at: polled.pricePublishedAtMs,
    };

  // Once the first range has drawn, the other ranges load quietly one after another into the session
  // cache, so a range tap draws from memory in the same frame instead of waiting on a request.
  const firstDrawn = history.status === 'ready';
  const venueRef = market.venueRef;
  useEffect(() => {
    if (!firstDrawn) return undefined;
    const abort = new AbortController();
    void (async () => {
      for (const option of CHART_RANGES) {
        if (abort.signal.aborted) return;
        await prefetchPhoenixMarketHistory(apiOrigin, venueRef, option.timeframe, abort.signal);
      }
    })();
    return () => abort.abort();
  }, [apiOrigin, firstDrawn, venueRef]);

  return (
    <MarketPriceChart
      candles={history.candles}
      liveAt={live?.at ?? 0}
      livePrice={live?.value ?? null}
      livePriceText={live?.text ?? null}
      liveTicks={streamed.ticks}
      mode={mode}
      onModeChange={setMode}
      onRangeChange={setRange}
      range={range}
      status={history.status}
      title={market.displayName}
    />
  );
});
