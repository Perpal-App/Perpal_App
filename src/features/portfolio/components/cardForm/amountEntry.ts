/** The most whole-number digits an amount may have; past this a figure is a typo, not an amount. */
const MAX_WHOLE_DIGITS = 12;

/**
 * Cleans what was typed or pasted into an amount field so it is always a valid figure:
 * - a comma counts as the decimal point (decimal-comma keyboards), and only the first point is kept;
 * - anything that is not a digit or that point is dropped (pasted currency signs, spaces, letters);
 * - leading zeros collapse ("007" becomes "7", "00.5" becomes "0.5", "." becomes "0.");
 * - the fraction stops at the token's own decimals, and the whole part at 12 digits.
 * Returns the previous value when the change only added something not allowed, so a refused key
 * does nothing rather than reshuffling the figure.
 */
export function cleanAmountEntry(next: string, previous: string, decimals: number | null): string {
  const normalized = next.replace(/,/gu, '.').replace(/[^\d.]/gu, '');
  const point = normalized.indexOf('.');
  let whole = point === -1 ? normalized : normalized.slice(0, point);
  let fraction = point === -1 ? null : normalized.slice(point + 1).replace(/\./gu, '');
  whole = whole.replace(/^0+(?=\d)/u, '');
  if (fraction !== null && whole.length === 0) whole = '0';
  if (whole.length > MAX_WHOLE_DIGITS) return previous;
  if (fraction !== null && decimals !== null) {
    if (decimals === 0) fraction = null;
    else if (fraction.length > decimals) {
      // Typing one digit too many is refused; a longer paste is cut to what the token supports.
      if (next.length === previous.length + 1) return previous;
      fraction = fraction.slice(0, decimals);
    }
  }
  return fraction === null ? whole : `${whole}.${fraction}`;
}

/**
 * A balance for the line under an amount field: two decimals, cut rather than rounded so it never
 * shows more than there is, with thousands grouped. A balance under a cent of a unit reads "<0.01"
 * instead of a misleading "0.00". Max still fills the exact figure.
 */
export function shortBalance(baseUnits: bigint, decimals: number): string {
  if (baseUnits <= 0n) return '0';
  const scale = 10n ** BigInt(decimals);
  const whole = baseUnits / scale;
  const cents = decimals >= 2 ? (baseUnits % scale) / 10n ** BigInt(decimals - 2) : 0n;
  if (whole === 0n && cents === 0n) return '<0.01';
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `${grouped}.${cents.toString().padStart(2, '0')}`;
}
