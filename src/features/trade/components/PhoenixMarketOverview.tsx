import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';

import { amountFromBaseUnits, formatCompactTokenPrice, formatCompactUsd, type Amount } from '@/domain/money/amount';
import { MarketStatsList } from '@/features/trade/components/MarketStatsList';
import { usePhoenixPublicMarket } from '@/features/trade/hooks/usePhoenixPublicMarket';
import {
  isPhoenixPriceTimestampCurrent,
  type PhoenixFundingSchedule,
  type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import type { PhoenixOrderBook, PhoenixOrderBookLevel } from '@/integrations/perps/phoenix/phoenixPublicMarket';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

const DEPTH_BPS = 10n;
const DEPTH_PERCENT = (Number(DEPTH_BPS) / 100).toFixed(2);
const GRAPH_WIDTH = 320;
const GRAPH_HEIGHT = 64;
const GRAPH_MID = GRAPH_WIDTH / 2;
const BASELINE = GRAPH_HEIGHT - 2;

type DepthSide = {
  readonly total: bigint;
  readonly levels: readonly { readonly distance: bigint; readonly total: bigint }[];
};

export function PhoenixMarketOverview({
  apiOrigin,
  fundingSchedule,
  snapshot,
  symbol,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  readonly fundingSchedule: PhoenixFundingSchedule | undefined;
  readonly snapshot: PhoenixMarketSnapshot | null;
  readonly symbol: string;
  readonly wsOrigin: string;
}) {
  const market = usePhoenixPublicMarket(apiOrigin, wsOrigin, symbol);
  const book = market.book?.symbol === symbol && isPhoenixPriceTimestampCurrent(market.book.publishedAtMs)
    ? market.book : null;
  const bid = book?.bids[0]?.price ?? null;
  const ask = book?.asks[0]?.price ?? null;
  const spread = bid !== null && ask !== null && ask.baseUnits >= bid.baseUnits
    ? amountFromBaseUnits(ask.baseUnits - bid.baseUnits, bid.decimals) : null;
  const depth = book !== null && bid !== null && ask !== null && spread !== null
    ? summarizeDepth(book, bid, ask) : null;
  const bidPercent = depth?.bidPercent ?? null;

  return (
    <View style={styles.section}>
      <View style={styles.split}>
        <View style={styles.row}>
          <Figure label="Bid liquidity" value={bidPercent === null ? null : `${bidPercent}%`} />
          <Figure align="center" label="Book mid" value={depth === null ? null : formatCompactTokenPrice(depth.mid)} />
          <Figure label="Ask liquidity" value={bidPercent === null ? null : `${100 - bidPercent}%`} align="right" />
        </View>
        {bidPercent === null ? null : (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.splitBar}>
            <View style={{ flex: bidPercent, backgroundColor: light.chart.up }} />
            <View style={{ flex: 100 - bidPercent, backgroundColor: light.chart.down }} />
          </View>
        )}
      </View>

      <MarketStatsList fundingSchedule={fundingSchedule} snapshot={snapshot} />

      <View style={styles.depth}>
        {book === null ? <Text style={styles.label}>Updating Phoenix depth…</Text> : null}
        <View style={styles.row}>
          <Figure label="Bid" value={bid === null ? null : formatCompactTokenPrice(bid)} />
          <Figure label="Spread" value={spread === null ? null : formatCompactTokenPrice(spread)} align="center" />
          <Figure label="Ask" value={ask === null ? null : formatCompactTokenPrice(ask)} align="right" />
        </View>
        {depth === null ? null : <DepthChart bids={depth.bids} asks={depth.asks} window={depth.window} />}
        <Text style={styles.range}>{`Depth within ±${DEPTH_PERCENT}% of mid`}</Text>
        <View style={styles.row}>
          <Figure label="Bid depth" value={depth === null ? null : formatCompactUsd(depth.bidValue)} />
          <Figure label="Ask depth" value={depth === null ? null : formatCompactUsd(depth.askValue)} align="right" />
        </View>
      </View>
    </View>
  );
}

function Figure({ align = 'left', label, value }: {
  readonly align?: 'left' | 'center' | 'right';
  readonly label: string;
  readonly value: string | null;
}) {
  return (
    <View accessible accessibilityLabel={`${label}, ${value ?? 'unavailable'}`} style={styles.figure}>
      <Text style={[styles.label, { textAlign: align }]}>{label}</Text>
      <Text style={[styles.value, { textAlign: align }]}>{value ?? '—'}</Text>
    </View>
  );
}

function summarizeDepth(book: PhoenixOrderBook, bid: Amount, ask: Amount) {
  const twiceMid = bid.baseUnits + ask.baseUnits;
  const window = twiceMid * DEPTH_BPS;
  const bids = depthSide(book.bids, twiceMid, window);
  const asks = depthSide(book.asks, twiceMid, window);
  const total = bids.total + asks.total;
  return {
    bids,
    asks,
    window,
    mid: amountFromBaseUnits(twiceMid / 2n, bid.decimals),
    bidValue: amountFromBaseUnits(bids.total, bid.decimals),
    askValue: amountFromBaseUnits(asks.total, ask.decimals),
    bidPercent: total === 0n ? null : Number((bids.total * 100n + total / 2n) / total),
  };
}

function depthSide(rows: readonly PhoenixOrderBookLevel[], twiceMid: bigint, window: bigint): DepthSide {
  const levels: { distance: bigint; total: bigint }[] = [];
  let total = 0n;
  for (const { price, notional } of rows) {
    const offset = price.baseUnits * 2n - twiceMid;
    const distance = (offset < 0n ? -offset : offset) * 10_000n;
    if (distance > window) break;
    total += notional.baseUnits;
    levels.push({ distance, total });
  }
  return { levels, total };
}

function DepthChart({ bids, asks, window }: {
  readonly bids: DepthSide;
  readonly asks: DepthSide;
  readonly window: bigint;
}) {
  const max = bids.total > asks.total ? bids.total : asks.total;
  if (max === 0n) return null;
  const bidPath = depthPath(bids, max, window, -1);
  const askPath = depthPath(asks, max, window, 1);

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height={GRAPH_HEIGHT} viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`} preserveAspectRatio="none">
        <Line x1={GRAPH_MID} x2={GRAPH_MID} y1={0} y2={BASELINE} stroke={colors.borderStrong} />
        <Path d={`${bidPath} V${BASELINE} H${GRAPH_MID} Z`} fill={light.chart.up} fillOpacity={light.chart.fillOpacity} />
        <Path d={`${askPath} V${BASELINE} H${GRAPH_MID} Z`} fill={light.chart.down} fillOpacity={light.chart.fillOpacity} />
        <Path d={bidPath} fill="none" stroke={light.chart.up} strokeWidth={2} />
        <Path d={askPath} fill="none" stroke={light.chart.down} strokeWidth={2} />
      </Svg>
    </View>
  );
}

function depthPath(side: DepthSide, max: bigint, window: bigint, direction: -1 | 1): string {
  const steps = side.levels.map(({ distance, total }) => {
    const x = GRAPH_MID + direction * Number(distance * BigInt(GRAPH_MID) / window);
    const y = BASELINE - Number(total * BigInt(BASELINE - 2) / max);
    return `H${x} V${y}`;
  });
  return `M${GRAPH_MID} ${BASELINE} ${steps.join(' ')} H${GRAPH_MID + direction * GRAPH_MID}`;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm },
  split: { gap: spacing.xs },
  splitBar: { flexDirection: 'row', height: spacing.xxs, borderRadius: radii.pill, overflow: 'hidden' },
  depth: { gap: spacing.sm, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  row: { flexDirection: 'row', gap: spacing.xs },
  figure: { flex: 1, minWidth: 0, gap: spacing.xxs },
  label: { ...typography.caption, color: colors.textSecondary },
  value: { ...typography.rowLabel, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  range: { ...typography.caption, color: colors.textSecondary, textAlign: 'center' },
});
