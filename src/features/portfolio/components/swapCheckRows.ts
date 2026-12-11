import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { amountFromBaseUnits, formatAmountWithCommas, formatFixedWithCommas } from '@/domain/money/amount';
import type { GoalHistory, GoalHistoryWindow } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';

export type SwapCheckRow = {
  readonly id: string;
  readonly label: string;
  /** A null value reserves the row for a pending read. */
  readonly value: string | null;
  readonly icon: Icon3DName;
  readonly tone?: 'down';
};

export function buildSwapCheck({
  amount, exit, exitUnavailable, from, history, historyPending, quoteExpected, receive,
}: {
  readonly amount: bigint | null;
  readonly exit: bigint | null;
  readonly exitUnavailable: boolean;
  readonly from: SwapToken;
  readonly history: GoalHistory | null;
  readonly historyPending: boolean;
  readonly quoteExpected: boolean;
  readonly receive: bigint | null;
}): readonly SwapCheckRow[] {
  const rows: SwapCheckRow[] = [];
  const entered = amount !== null && amount > 0n;
  const quoted = entered && receive !== null && receive > 0n;

  if (quoted && exit !== null && exit > 0n) {
    rows.push({
      id: 'back',
      icon: 'roundTrip',
      label: 'Swap back estimate',
      value: `${formatAmountWithCommas(amountFromBaseUnits(exit, from.decimals))} ${from.symbol}`,
    });
  } else if (entered && (quoted || quoteExpected) && !exitUnavailable) {
    rows.push({ id: 'back', icon: 'roundTrip', label: 'Swap back estimate', value: null });
  }

  if (history !== null) {
    rows.push(historyRow('move-30d', '30-day move', history));
    if (history.worstWeek !== null) {
      rows.push(historyRow('worst-week', 'Worst week', history.worstWeek));
    }
  } else if (historyPending) {
    rows.push({ id: 'move-30d', icon: 'calendar', label: '30-day move', value: null });
    rows.push({ id: 'worst-week', icon: 'calendar', label: 'Worst week', value: null });
  }

  return rows;
}

function historyRow(id: string, label: string, window: GoalHistoryWindow): SwapCheckRow {
  const start = BigInt(window.start.priceUsd.replace('.', ''));
  const delta = BigInt(window.end.priceUsd.replace('.', '')) - start;
  const magnitude = delta < 0n ? -delta : delta;
  const bps = (magnitude * 10_000n + start / 2n) / start;
  const percent = formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2);
  return {
    id,
    icon: delta < 0n ? 'trendDown' : delta > 0n ? 'trend' : 'calendar',
    label,
    value: bps === 0n && magnitude > 0n
      ? `${delta < 0n ? 'Down' : 'Up'} <0.01%`
      : `${delta < 0n ? '−' : delta > 0n ? '+' : ''}${percent}%`,
    ...(delta < 0n ? { tone: 'down' } : {}),
  };
}
