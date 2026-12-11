import { memo, useContext, useEffect, useState } from 'react';
import { formatPerpPrice } from '@/domain/money/amount';
import {
  CHART_RANGES,
  type ChartMode,
  type ChartRange,
} from '@/features/trade/components/chart/chartSeries';
import { MarketPriceChart } from '@/features/trade/components/chart/MarketPriceChart';
import { MarketMarkContext } from '@/features/trade/hooks/useLiveMarkPrice';
import {
  prefetchPhoenixMarketHistory,
  usePhoenixMarketHistory,
} from '@/features/trade/hooks/usePhoenixMarketHistory';
import type { PhoenixMarket } from '@/integrations/perps/phoenix/phoenixMarketData';

/**
 * The chart owns the chosen range, type, candles, and background range prefetch.
 *
 * It reads the shared mark directly so live ticks do not re-render the workspace's account panels.
 */
export const MarketChartSection = memo(function MarketChartSection({
  apiOrigin,
  market,
}: {
  readonly apiOrigin: string;
  readonly market: PhoenixMarket;
}) {
  const [range, setRange] = useState<ChartRange>('1D');
  const [mode, setMode] = useState<ChartMode>('line');
  const timeframe = CHART_RANGES.find((option) => option.id === range)?.timeframe ?? '15m';
  const { snapshot, ticks } = useContext(MarketMarkContext);
  const history = usePhoenixMarketHistory(apiOrigin, market.venueRef, timeframe, true);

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
      liveAt={snapshot?.pricePublishedAtMs ?? 0}
      livePrice={snapshot === null ? null : Number(snapshot.price.baseUnits) / 10 ** snapshot.price.decimals}
      livePriceText={snapshot === null ? null : formatPerpPrice(snapshot.price)}
      liveTicks={ticks}
      mode={mode}
      onModeChange={setMode}
      onRangeChange={setRange}
      range={range}
      status={history.status}
      title={market.displayName}
    />
  );
});
