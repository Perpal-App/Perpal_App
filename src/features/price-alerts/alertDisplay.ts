import { alertAssetSymbol, type PriceAlert } from '@/integrations/price-alerts/protocol';
import { usdAlertPrice } from '@/integrations/price-alerts/notificationText';

export { usdAlertPrice };

export function priceAlertTitle(alert: PriceAlert): string {
  return `${alertAssetSymbol(alert.asset)} spot ${alert.direction} ${usdAlertPrice(alert.target)}`;
}

const SUB_DOLLAR_DIGITS = 4;

/**
 * A live price for the alert setup, at a glance: two places from $1 up (`$47,915.49`), rounded half up;
 * under $1, four significant digits (`$0.00002345`), since two places would read `$0.00` for most tokens.
 * Exact decimal-string arithmetic, never a float.
 */
export function setupAlertPrice(price: string): string {
  const [whole = '0', fraction = ''] = price.split('.');
  if (/[1-9]/u.test(whole)) {
    const cents = BigInt(whole + fraction.padEnd(3, '0').slice(0, 3));
    const rounded = (cents + 5n) / 10n;
    const text = rounded.toString().padStart(3, '0');
    return usdAlertPrice(`${text.slice(0, -2)}.${text.slice(-2)}`);
  }
  const lead = fraction.search(/[1-9]/u);
  if (lead === -1) return '$0.00';
  const kept = fraction.slice(0, lead + SUB_DOLLAR_DIGITS);
  return usdAlertPrice(`0.${kept.replace(/0+$/u, '').padEnd(2, '0')}`);
}

/** How many decimals the target takes: cents from $1 up, the token's own precision under it. */
export function alertTargetDecimals(price: string | null, fallback: number): number {
  if (price === null) return fallback;
  const [whole = '0'] = price.split('.');
  return /[1-9]/u.test(whole) ? 2 : fallback;
}

/** How far the target is from the price now: its side, the move in percent, and the move in dollars. */
export type TargetMove =
  | { readonly side: 'same' }
  | { readonly side: 'up' | 'down'; readonly percent: string; readonly change: string };

const SCALE_DIGITS = 30;

/**
 * The target's distance from the price now, as parts for the hint line: `up`, `2.15%` (`<0.01%` when tiny)
 * and `$928.52`, the dollars at the setup price's precision. Exact decimal-string arithmetic, never a float.
 */
export function targetDistance(target: string, price: string): TargetMove | null {
  const scale = (value: string) => {
    const [whole = '0', fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(SCALE_DIGITS, '0').slice(0, SCALE_DIGITS));
  };
  const now = scale(price);
  if (now === 0n) return null;
  const difference = scale(target) - now;
  if (difference === 0n) return { side: 'same' };
  const magnitude = difference < 0n ? -difference : difference;
  const bps = (magnitude * 10_000n + now / 2n) / now;
  const whole = (bps / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const percent = bps === 0n ? '<0.01%' : `${whole}.${(bps % 100n).toString().padStart(2, '0')}%`;
  const digits = magnitude.toString().padStart(SCALE_DIGITS + 1, '0');
  const dollars = `${digits.slice(0, -SCALE_DIGITS)}.${digits.slice(-SCALE_DIGITS)}`;
  return { side: difference < 0n ? 'down' : 'up', percent, change: setupAlertPrice(dollars) };
}
