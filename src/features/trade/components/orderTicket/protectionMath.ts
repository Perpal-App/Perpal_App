import { amountFromBaseUnits, parseAmount, type Amount } from '@/domain/money/amount';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';

const USD_DECIMALS = 6;
/** Prices are worked at the venue's ten places, then rounded to the market's tick. */
const PRICE_DECIMALS = 10;

/** What a take-profit or stop-loss estimate is worked from: a new order on the ticket, or an open position. */
export type ProtectionBasis = TicketBasis | PositionBasis;

/** A new order: it would open at the live mark, at the ticket's collateral and leverage. */
export type TicketBasis = {
  /** The collateral entered, as typed (`12.5`), or empty. */
  readonly collateral: string;
  readonly leverage: number;
  /** The live mark the order would open at, or `null` until the feed has it. */
  readonly mark: Amount | null;
  readonly side: PhoenixOrderSide;
  /** The market's price step (`0.1`). */
  readonly tickSize: string;
};

/**
 * An open position: returns are measured from its entry on the margin it holds, the way its card shows
 * them, and the live mark only decides which targets are still ahead of the price.
 */
export type PositionBasis = {
  readonly kind: 'position';
  readonly entry: Amount;
  /** Size × entry, in USD. */
  readonly entryValue: Amount;
  /** The margin it holds, in USD, or `null` while that is not known (no targets then, only the dollar estimate). */
  readonly margin: Amount | null;
  readonly mark: Amount | null;
  readonly side: PhoenixOrderSide;
  readonly tickSize: string;
};

/**
 * Either basis in one form: the price returns are measured from, the multiple (`num / den`) that turns a
 * price move into a return on margin, and the notional a dollar figure is worked on.
 */
type Anchor = {
  readonly price: bigint;
  readonly num: bigint;
  readonly den: bigint;
  readonly notional: bigint | null;
};

function anchorOf(basis: ProtectionBasis): Anchor | null {
  if ('kind' in basis) {
    const price = widen(basis.entry);
    const notional = usdUnits(basis.entryValue);
    const margin = basis.margin === null ? 0n : usdUnits(basis.margin);
    if (price <= 0n) return null;
    // Without the margin there is no return to aim at; the dollar estimate still holds.
    return { price, num: margin > 0n ? notional : 0n, den: margin > 0n ? margin : 1n, notional };
  }
  if (basis.mark === null || basis.leverage < 1) return null;
  const lev = BigInt(Math.max(1, Math.floor(basis.leverage)));
  let collateral: bigint | null = null;
  try {
    collateral = basis.collateral === '' ? null : parseAmount(basis.collateral, USD_DECIMALS).baseUnits;
  } catch {
    collateral = null;
  }
  return { price: widen(basis.mark), num: lev, den: 1n, notional: collateral === null || collateral === 0n ? null : collateral * lev };
}
/** A trigger's outcome: the profit or loss in USD, its return on the collateral, and whether it liquidates first. */
export type ProtectionOutcome = {
  readonly pnl: Amount | null;
  /** `null` for a position whose margin is not known. */
  readonly roeBps: number | null;
  readonly liquidatesFirst: boolean;
};

/**
 * The trigger price that returns `roePercent` on the collateral (`+50` take profit, `-25` stop loss), for
 * the side and leverage on the ticket, rounded to the market's tick and written as the field would hold it
 * (`48615.2`). `null` without a mark or for a move past liquidation. All in integers: the price is what the
 * order will carry, so it is never worked in floating point.
 */
export function triggerPriceFor(basis: ProtectionBasis, roePercent: number): string | null {
  const anchor = anchorOf(basis);
  if (anchor === null || anchor.num === 0n || !Number.isInteger(roePercent) || roePercent <= -100) return null;
  const direction = basis.side === 'long' ? 1n : -1n;
  const scale = anchor.num * 100n;
  const price = (anchor.price * (scale + direction * BigInt(roePercent) * anchor.den)) / scale;
  const tick = tickUnits(basis.tickSize);
  if (price <= 0n || tick === null) return null;
  const rounded = ((price + tick / 2n) / tick) * tick;
  // A position's target the price has already passed would fire at once: it is not offered.
  if (basis.mark !== null) {
    const mark = widen(basis.mark);
    const ahead = (rounded - mark) * direction * BigInt(Math.sign(roePercent));
    if (ahead <= 0n) return null;
  }
  return decimalText(rounded, PRICE_DECIMALS, placesOf(basis.tickSize));
}

/**
 * What the ticket's position would make or lose if it closed at `price`: its size is the collateral times
 * the leverage at the mark. The USD figure needs a collateral; the return does not. `null` without a mark
 * or a usable price. Display only; the order is never built from it.
 */
export function outcomeAt(basis: ProtectionBasis, price: string): ProtectionOutcome | null {
  const anchor = anchorOf(basis);
  if (anchor === null || !/^\d+(?:\.\d+)?$/u.test(price)) return null;
  let trigger: bigint;
  try {
    trigger = parseAmount(price, PRICE_DECIMALS).baseUnits;
  } catch {
    return null;
  }
  const from = anchor.price;
  if (trigger <= 0n) return null;
  const direction = basis.side === 'long' ? 1n : -1n;
  const pnl = anchor.notional === null ? null
    : amountFromBaseUnits((anchor.notional * (trigger - from) * direction) / from, USD_DECIMALS);
  if (anchor.num === 0n) return pnl === null ? null : { pnl, roeBps: null, liquidatesFirst: false };
  const roeBps = Number(((trigger - from) * direction * anchor.num * 10_000n) / (from * anchor.den));
  return { pnl, roeBps, liquidatesFirst: roeBps <= -10_000 };
}

function usdUnits(amount: Amount): bigint {
  const shift = USD_DECIMALS - amount.decimals;
  return shift >= 0 ? amount.baseUnits * 10n ** BigInt(shift) : amount.baseUnits / 10n ** BigInt(-shift);
}

function widen(amount: Amount): bigint {
  const shift = PRICE_DECIMALS - amount.decimals;
  return shift >= 0 ? amount.baseUnits * 10n ** BigInt(shift) : amount.baseUnits / 10n ** BigInt(-shift);
}

function tickUnits(tick: string): bigint | null {
  try {
    const units = parseAmount(tick, PRICE_DECIMALS).baseUnits;
    return units > 0n ? units : null;
  } catch {
    return null;
  }
}

function placesOf(tick: string): number {
  return (tick.split('.')[1] ?? '').replace(/0+$/u, '').length;
}

/** Base units as a plain decimal at `places`, no grouping: the form a price field holds. */
function decimalText(units: bigint, decimals: number, places: number): string {
  const whole = units / 10n ** BigInt(decimals);
  const fraction = (units % 10n ** BigInt(decimals)).toString().padStart(decimals, '0').slice(0, places);
  return places === 0 ? whole.toString() : `${whole}.${fraction}`;
}
