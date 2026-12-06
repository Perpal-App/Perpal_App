import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { formatGoalUsdc, summarizeGoal } from '@/domain/goals/goalPlan';
import { amountFromBaseUnits, formatAmountWithCommas, formatFixedWithCommas, truncateAmount } from '@/domain/money/amount';
import type { GoalHistory, GoalHistoryWindow } from '@/integrations/market-data/goalHistoryProtocol';
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import type { SwapTokenMarketContext } from '@/integrations/solana/swapTokenCatalogProtocol';

/**
 * One row of the check. `value: null` (and `detail: null`) is a placeholder: the row is waiting on a
 * quote, and it holds its place and height with a shimmer instead of vanishing and coming back.
 */
export type SwapCheckRow = {
  /** Stable identity across states, so a row that changes what it says updates in place. */
  readonly id: string;
  readonly label: string;
  readonly value: string | null;
  readonly icon: Icon3DName;
  readonly tone?: 'down';
  readonly detail?: string | null;
  /** Colours the detail line: green for a gain, red for a loss (the words say which, too). */
  readonly detailTone?: 'up' | 'down';
};

const REFERENCE_MAX_AGE_MS = 180_000;
const REFERENCE_MAX_SKEW_MS = 120_000;
const RATE_DECIMALS = 18;
const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);

export function buildSwapCheck(input: {
  readonly amount: bigint | null;
  readonly receive: bigint | null;
  readonly exit: bigint | null;
  /**
   * A quote for the entered amount is on its way or showing. The quote's rows keep their place, as
   * placeholders, from the first digit to the figures, so the panel's height never steps while it
   * loads. False only once no quote can come (a failed or refused quote).
   */
  readonly quoteExpected: boolean;
  /** The swap-back quote failed, so its row is dropped instead of waiting forever. */
  readonly exitUnavailable: boolean;
  /**
   * Network fees for the round trip, in the source token's base units, only when the source token is
   * the one fees are paid in (SOL). They come off the swap-back total; any other token's total has no
   * fee in it, because the fee is paid in SOL and shown on its own line.
   */
  readonly sourceFee: bigint | null;
  readonly from: SwapToken;
  readonly to: SwapToken;
  readonly fromMarket: SwapTokenMarketContext | null;
  readonly toMarket: SwapTokenMarketContext | null;
  readonly goal: { readonly plan: Parameters<typeof summarizeGoal>[0]; readonly sourceBalance: bigint | null } | null;
  readonly history: { readonly data: GoalHistory; readonly symbol: string } | null;
  /**
   * Market prices or history are still on their first read. Their rows show as placeholders from the
   * moment the card opens, so the card opens at its full height instead of growing as each answer lands.
   */
  readonly marketPending: boolean;
  readonly historyPending: { readonly symbol: string } | null;
  readonly usdcMint: string;
  readonly usdtMint: string;
  readonly nowMs: number;
}): { readonly rows: readonly SwapCheckRow[]; readonly hasSpotReference: boolean } {
  const { amount, receive, exit, from, to, fromMarket, toMarket, goal, history } = input;
  const rows: SwapCheckRow[] = [];
  const entered = amount !== null && amount > 0n;
  const inputIsStable = (from.mint === input.usdcMint || from.mint === input.usdtMint) && from.mint !== '';
  const base = inputIsStable ? to : from;
  const counter = inputIsStable ? from : to;

  const quoted = entered && receive !== null && receive > 0n;
  const rateIndex = rows.length;
  const pending = entered && !quoted && input.quoteExpected;
  if (pending) rows.push({ id: 'rate', icon: 'tag', label: 'Jupiter rate', value: null });
  if (quoted) {
    const baseUnits = inputIsStable ? receive : amount;
    const counterUnits = inputIsStable ? amount : receive;
    rows.push({
      id: 'rate',
      icon: 'tag',
      label: 'Jupiter rate',
      value: rateText(counterUnits * unit(base), baseUnits * unit(counter), base, counter),
    });
  }


  const fromPrice = spotPrice(fromMarket, from, input.nowMs);
  const toPrice = spotPrice(toMarket, to, input.nowMs);
  const hasSpotReference = fromPrice !== null && toPrice !== null &&
    Math.abs(fromPrice.asOfMs - toPrice.asOfMs) <= REFERENCE_MAX_SKEW_MS;
  if (hasSpotReference) {
    const basePrice = inputIsStable ? toPrice : fromPrice;
    const counterPrice = inputIsStable ? fromPrice : toPrice;
    const comparison = entered && receive !== null && receive > 0n
      ? compareQuotedOutput(
          receive * toPrice.units * unit(from) * fromPrice.scale,
          amount * fromPrice.units * unit(to) * toPrice.scale,
        )
      : null;
    const rate = rows[rateIndex];
    if (pending && rate !== undefined) {
      rows[rateIndex] = { ...rate, detail: null };
    } else if (quoted && rate !== undefined && comparison !== null) {
      // One row, not two: the quote, and how it sits against the market price under it.
      rows[rateIndex] = { ...rate, detail: comparison };
    } else if (!quoted) {
      rows.push({
        id: 'rate',
        icon: 'gauge',
        label: 'CoinGecko rate',
        value: rateText(basePrice.units * counterPrice.scale, counterPrice.units * basePrice.scale, base, counter),
      });
    }
  }

  if (!hasSpotReference && input.marketPending) {
    const rate = rows[rateIndex];
    if (rate !== undefined) rows[rateIndex] = { ...rate, detail: null };
    else rows.push({ id: 'rate', icon: 'gauge', label: 'CoinGecko rate', value: null });
  }

  if (history === null && input.historyPending !== null) {
    // A neutral calendar until the move is known, then the rising or falling trend.
    const { symbol } = input.historyPending;
    rows.push({ id: `${symbol} 30-day move`, icon: 'calendar', label: `${symbol} 30-day move`, value: null });
    rows.push({ id: `${symbol} worst 7-day move`, icon: 'calendar', label: `${symbol} worst 7-day move`, value: null });
  }
  if (history !== null) {
    rows.push(historyRow(`${history.symbol} 30-day move`, history.data));
    if (history.data.worstWeek !== null) {
      rows.push(historyRow(`${history.symbol} worst 7-day move`, history.data.worstWeek));
    }
  }

  if (goal !== null && from.mint === input.usdcMint && goal.sourceBalance !== null && entered && goal.sourceBalance >= amount) {
    const after = summarizeGoal(goal.plan, goal.sourceBalance, amount);
    rows.push(after.shortfallBaseUnits > 0n
      ? { id: 'goal', icon: 'target', label: 'Goal Check', value: `${formatGoalUsdc(after.shortfallBaseUnits)} short`, tone: 'down' }
      : { id: 'goal', icon: 'target', label: 'Goal Check', value: `${formatGoalUsdc(after.flexibleBaseUnits)} free` });
  }

  if (quoted && exit !== null && exit > 0n) {
    const back = input.sourceFee === null || input.sourceFee >= exit ? exit : exit - input.sourceFee;
    const difference = back - amount;
    const bps = (difference * 10_000n) / amount;
    const magnitude = bps < 0n ? -bps : bps;
    rows.push({
      id: 'back',
      icon: 'roundTrip',
      label: 'Swap back estimate',
      value: `${formatAmountWithCommas(amountFromBaseUnits(back, from.decimals))} ${from.symbol}`,
      detail: roundTripText(difference, magnitude, from),
      ...(difference === 0n ? {} : { detailTone: difference < 0n ? 'down' as const : 'up' as const }),
    });
  } else if ((pending || quoted) && !input.exitUnavailable) {
    rows.push({ id: 'back', icon: 'roundTrip', label: 'Swap back estimate', value: null, detail: null });
  }

  return { rows, hasSpotReference };
}

/**
 * The round trip as its percentage and the exact amount it comes to, unsigned: `0.02% ≈ 0.004461 USDC
 * loss`. Direction is in the word (gain or loss) and in the row's colour (`detailTone`), never in a
 * sign alone. The amount is exact, every decimal the quote carries.
 */
function roundTripText(difference: bigint, bps: bigint, from: SwapToken): string {
  if (difference === 0n) return 'Same amount';
  const percent = bps === 0n ? '<0.01' : formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2);
  const amount = formatAmountWithCommas(amountFromBaseUnits(difference < 0n ? -difference : difference, from.decimals));
  return `${percent}% · ${amount} ${from.symbol} ${difference < 0n ? 'less' : 'more'}`;
}

function historyRow(label: string, window: GoalHistoryWindow): SwapCheckRow {
  const start = BigInt(window.start.priceUsd.replace('.', ''));
  const delta = BigInt(window.end.priceUsd.replace('.', '')) - start;
  const magnitude = delta < 0n ? -delta : delta;
  const bps = (magnitude * 10_000n + start / 2n) / start;
  const percent = formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2);
  return {
    id: label,
    // A falling move is the red falling trend, a rising one the green rising trend.
    icon: delta < 0n ? 'trendDown' : delta > 0n ? 'trend' : 'calendar',
    label,
    value: bps === 0n && magnitude > 0n
      ? `${delta < 0n ? 'Down' : 'Up'} <0.01%`
      : `${delta < 0n ? '−' : delta > 0n ? '+' : ''}${percent}%`,
    ...(delta < 0n ? { tone: 'down' } : {}),
  };
}

function unit(token: SwapToken): bigint {
  return 10n ** BigInt(token.decimals);
}

function spotPrice(context: SwapTokenMarketContext | null, token: SwapToken, nowMs: number) {
  if (context === null || context.mint !== token.mint || context.decimals !== token.decimals ||
    !Number.isSafeInteger(context.asOfMs) || context.asOfMs > nowMs + 5_000 ||
    nowMs - context.asOfMs > REFERENCE_MAX_AGE_MS || typeof context.priceUsd !== 'string' ||
    !/^\d{1,16}(?:\.\d{1,64})?$/u.test(context.priceUsd)) return null;
  const [whole, fraction = ''] = context.priceUsd.split('.');
  const units = BigInt(`${whole}${fraction}`);
  return units === 0n ? null : { units, scale: 10n ** BigInt(fraction.length), asOfMs: context.asOfMs };
}

function rateText(numerator: bigint, denominator: bigint, base: SwapToken, counter: SwapToken): string {
  const units = numerator * RATE_SCALE / denominator;
  // Two places from one unit up (58.40 USDC / SOL); four significant figures below it.
  const places = units >= RATE_SCALE ? 2 : Math.min(RATE_DECIMALS, Math.max(0, RATE_DECIMALS - units.toString().length) + 4);
  const amount = amountFromBaseUnits(units, RATE_DECIMALS);
  const value = units === 0n
    ? '<0.000000000000000001'
    : units >= RATE_SCALE
      // Always two places from one unit up, so a refresh never shortens 58.40 to 58.4.
      ? formatFixedWithCommas(truncateAmount(amount, 2), 2)
      : formatAmountWithCommas(truncateAmount(amount, places));
  return `${value} ${counter.symbol} / ${base.symbol}`;
}

function compareQuotedOutput(quoted: bigint, reference: bigint): string {
  const difference = quoted - reference;
  const magnitude = difference < 0n ? -difference : difference;
  if (magnitude * 10_000n < reference) return 'Within 0.01% of CoinGecko';
  const bps = (magnitude * 10_000n + reference / 2n) / reference;
  const percent = bps > 10_000n ? 'over 100%' : `${formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2)}%`;
  return `${percent} ${difference < 0n ? 'fewer' : 'more'} tokens vs CoinGecko`;
}
