import { useMemo } from 'react';

import { readAppConfig } from '@/config/appConfig';
import { formatSignedBpsPercent, formatSignedDetailedUsd } from '@/domain/money/amount';
import { positionFigures } from '@/domain/portfolio/positionFigures';
import { tradeSymbolOf, type NotificationFact } from '@/features/home/components/notificationSummary';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { useLivePositions } from '@/features/trade/public';
import { isStalePending, type InAppNotification } from '@/storage/inAppNotifications';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const MINUS = '\u2212';
/** An event this long before the position's open time still belongs to it (clocks and fill lag). */
const OPEN_SLACK_MS = 2 * 60_000;
const NO_POSITIONS = [] as const;

/**
 * An expanded trade event's details while its trade is still live: where it stands and its profit or loss
 * at the streamed mark, and nothing else. `null` when the trade is closed, failed, or not a trade, so the
 * row shows its basic facts instead.
 *
 * Mounted only while the row is open, so the price feed is held only while someone is reading it.
 */
export function useLiveTradeFacts(item: InAppNotification): readonly NotificationFact[] | null {
  const config = readAppConfig();
  const session = useTradingSession();
  const apiOrigin = config.ok ? config.value.perps.phoenixApiOrigin : '';
  const symbol = tradeSymbolOf(item);
  const settled = item.outcome === 'error' || item.status === 'failed' || item.status === 'cancelled' ||
    item.status === 'liquidated' || item.trade?.action === 'close' || isStalePending(item, Date.now());
  const watching = symbol !== null && !settled;
  const { snapshot } = usePhoenixPortfolio(apiOrigin, watching && session.status === 'ready' ? session.mainWalletAddress : null);

  const position = useMemo(() => {
    if (!watching || snapshot === null) return null;
    return snapshot.positions.find((row) => row.symbol === symbol &&
      (item.trade?.side === undefined || row.side === item.trade.side) &&
      (row.openedAtMs === null || item.createdAtMs >= row.openedAtMs - OPEN_SLACK_MS)) ?? null;
  }, [item.createdAtMs, item.trade?.side, snapshot, symbol, watching]);
  const order = useMemo(() => (
    !watching || snapshot === null || position !== null ? null
      : snapshot.orders.find((row) => row.symbol === symbol && !row.reduceOnly) ?? null
  ), [position, snapshot, symbol, watching]);

  const live = useLivePositions({
    apiOrigin,
    assetOrigin: config.ok ? config.value.perps.phoenixAssetOrigin : '',
    positions: position === null ? NO_POSITIONS : [position],
    wsOrigin: config.ok ? config.value.perps.phoenixWsOrigin : '',
  });

  if (position !== null) {
    const facts = live(position);
    const figures = positionFigures(position, facts.snapshot?.price ?? null, facts.leverage);
    const pnl = figures?.unrealizedPnl ?? null;
    const bps = figures === null ? null : figures.roeBps ?? figures.pnlBps;
    const side = position.side === 'long' ? 'Long' : 'Short';
    return [
      { icon: 'info', label: 'Status', value: `${side} open`, status: 'done' },
      {
        icon: 'trend',
        label: 'PnL',
        value: pnl === null ? '--'
          : `${formatSignedDetailedUsd(pnl)}${bps === null ? '' : ` · ${formatSignedBpsPercent(bps).replace('-', MINUS)}`}`,
        ...(pnl === null || pnl.baseUnits === 0n ? {} : { tone: pnl.baseUnits > 0n ? 'up' as const : 'down' as const }),
      },
    ];
  }
  if (order !== null) {
    return [
      { icon: 'info', label: 'Status', value: 'Waiting to fill', status: 'pending' },
      { icon: 'dollar', label: 'Price', value: `$${order.price}` },
    ];
  }
  return null;
}
