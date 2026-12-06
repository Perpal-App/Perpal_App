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
  readonly label: string;
  readonly value: string | null;
  readonly icon: Icon3DName;
  readonly tone?: 'down';
  readonly detail?: string | null;
};

const REFERENCE_MAX_AGE_MS = 180_000;
const REFERENCE_MAX_SKEW_MS = 120_000;
const RATE_DECIMALS = 18;
const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);
const HISTORY_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function buildSwapCheck(input: {
  readonly amount: bigint | null;
  readonly receive: bigint | null;
  readonly exit: bigint | null;
  /** A quote for the entered amount is on its way (a new amount was typed). */
  readonly quotePending: boolean;
  /** The swap-back quote is on its way. */
  readonly exitPending: boolean;
  readonly from: SwapToken;
  readonly to: SwapToken;
  readonly fromMarket: SwapTokenMarketContext | null;
  readonly toMarket: SwapTokenMarketContext | null;
  readonly goal: { readonly plan: Parameters<typeof summarizeGoal>[0]; readonly sourceBalance: bigint | null } | null;
  readonly history: { readonly data: GoalHistory; readonly symbol: string } | null;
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
  const pending = entered && !quoted && input.quotePending;
  if (pending) rows.push({ icon: 'tag', label: 'Quoted rate', value: null });
  if (quoted) {
    const baseUnits = inputIsStable ? receive : amount;
    const counterUnits = inputIsStable ? amount : receive;
    rows.push({
      icon: 'tag',
      label: 'Quoted rate',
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
        icon: 'gauge',
        label: 'Market rate',
        value: rateText(basePrice.units * counterPrice.scale, counterPrice.units * basePrice.scale, base, counter),
      });
    }
  }

  if (history !== null) {
    rows.push(historyRow('30-day move', history.data, history.symbol));
    if (history.data.worstWeek !== null) {
      rows.push(historyRow('Worst 7-day move', history.data.worstWeek, history.symbol));
    }
  }

  if (goal !== null && from.mint === input.usdcMint && goal.sourceBalance !== null && entered && goal.sourceBalance >= amount) {
    const after = summarizeGoal(goal.plan, goal.sourceBalance, amount);
    rows.push(after.shortfallBaseUnits > 0n
      ? { icon: 'target', label: 'Goal Check', value: `${formatGoalUsdc(after.shortfallBaseUnits)} short`, tone: 'down' }
      : { icon: 'target', label: 'Goal Check', value: `${formatGoalUsdc(after.flexibleBaseUnits)} free` });
  }

  if (entered && (pending || (quoted && input.exitPending)) && !(exit !== null && exit > 0n && quoted)) {
    rows.push({ icon: 'roundTrip', label: 'Swap back estimate', value: null, detail: null });
  } else if (entered && receive !== null && receive > 0n && exit !== null && exit > 0n) {
    const difference = exit - amount;
    const delta = formatAmountWithCommas(amountFromBaseUnits(difference < 0n ? -difference : difference, from.decimals));
    rows.push({
      icon: 'roundTrip',
      label: 'Swap back estimate',
      value: `${formatAmountWithCommas(amountFromBaseUnits(exit, from.decimals))} ${from.symbol}`,
      detail: difference === 0n
        ? 'Same amount before network fees'
        : `${delta} ${from.symbol} ${difference < 0n ? 'less' : 'more'} before network fees`,
    });
  }

  return { rows, hasSpotReference };
}

/**
 * The quoted rate between a swap's two sides, priced in the stablecoin when one side is one
 * (`58.40 USDC / SOL`), for the review. Exact integer maths, cut, never rounded up.
 */
export function quotedRateText(amount: bigint, receive: bigint, from: SwapToken, to: SwapToken, usdcMint: string, usdtMint: string): string {
  const inputIsStable = (from.mint === usdcMint || from.mint === usdtMint) && from.mint !== '';
  const base = inputIsStable ? to : from;
  const counter = inputIsStable ? from : to;
  const baseUnits = inputIsStable ? receive : amount;
  const counterUnits = inputIsStable ? amount : receive;
  return rateText(counterUnits * unit(base), baseUnits * unit(counter), base, counter);
}

function historyRow(label: string, window: GoalHistoryWindow, symbol: string): SwapCheckRow {
  const start = BigInt(window.start.priceUsd.replace('.', ''));
  const delta = BigInt(window.end.priceUsd.replace('.', '')) - start;
  const magnitude = delta < 0n ? -delta : delta;
  const bps = (magnitude * 10_000n + start / 2n) / start;
  const percent = formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2);
  return {
    // A falling move is the red falling trend, a rising one the green rising trend.
    icon: delta < 0n ? 'trendDown' : delta > 0n ? 'trend' : 'calendar',
    label,
    value: bps === 0n && magnitude > 0n
      ? `${delta < 0n ? 'Down' : 'Up'} <0.01%`
      : `${delta < 0n ? '−' : delta > 0n ? '+' : ''}${percent}%`,
    detail: `${symbol} · ${HISTORY_DATE.format(window.start.atMs)} – ${HISTORY_DATE.format(window.end.atMs)} UTC`,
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
  if (magnitude * 10_000n < reference) return 'Quote within 0.01% of spot';
  const bps = (magnitude * 10_000n + reference / 2n) / reference;
  const percent = bps > 10_000n ? 'over 100%' : `${formatFixedWithCommas(amountFromBaseUnits(bps, 2), 2)}%`;
  return `Quote ${percent} ${difference < 0n ? 'below' : 'above'} spot`;
}
