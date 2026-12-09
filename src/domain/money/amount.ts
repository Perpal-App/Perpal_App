/**
 * Base-unit money primitives.
 *
 * Every on-chain amount is an integer in the token's smallest unit (lamports for
 * SOL, 1e6 units for a 6-decimal stablecoin). Amounts are carried as `bigint` and
 * never as `number`, because IEEE-754 silently loses precision above 2^53 and
 * rounds fractions — either of which corrupts an order size or a collateral
 * balance. Nothing in this module accepts or returns a float.
 */

export type TokenDecimals = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;

/** An exact amount in a token's smallest unit, tagged with its scale. */
export type Amount = {
  readonly baseUnits: bigint;
  readonly decimals: TokenDecimals;
};

export class AmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AmountError';
  }
}

const DIGITS_ONLY = /^\d+$/;

export function amountFromBaseUnits(
  baseUnits: bigint,
  decimals: TokenDecimals,
): Amount {
  return { baseUnits, decimals };
}

export function zeroAmount(decimals: TokenDecimals): Amount {
  return { baseUnits: 0n, decimals };
}

/**
 * Parses a human decimal string ("1.25", "0.000001") into base units.
 *
 * Rejects rather than rounds when the input has more precision than the token
 * supports, so a user can never silently lose a fraction of a deposit. Accepts
 * only plain decimal notation: no exponents, no thousands separators, no spaces.
 */
export function parseAmount(input: string, decimals: TokenDecimals): Amount {
  const trimmed = input.trim();

  if (trimmed.length === 0) {
    throw new AmountError('Amount is empty.');
  }

  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole = '', fraction = ''] = unsigned.split('.');

  if (unsigned.split('.').length > 2) {
    throw new AmountError('Too many decimal points.');
  }

  if (whole.length === 0 && fraction.length === 0) {
    throw new AmountError('Amount has no digits.');
  }

  if (whole.length > 0 && !DIGITS_ONLY.test(whole)) {
    throw new AmountError('Use digits only.');
  }

  if (fraction.length > 0 && !DIGITS_ONLY.test(fraction)) {
    throw new AmountError('Use digits only.');
  }

  if (fraction.length > decimals) {
    throw new AmountError(
      `Up to ${decimals} decimals.`,
    );
  }

  const padded = fraction.padEnd(decimals, '0');
  const magnitude = BigInt(`${whole === '' ? '0' : whole}${padded}`);

  return { baseUnits: negative ? -magnitude : magnitude, decimals };
}

/** Renders base units as an exact decimal string. Never rounds. */
export function formatAmount(amount: Amount): string {
  const negative = amount.baseUnits < 0n;
  const digits = (negative ? -amount.baseUnits : amount.baseUnits).toString();

  if (amount.decimals === 0) {
    return negative ? `-${digits}` : digits;
  }

  const padded = digits.padStart(amount.decimals + 1, '0');
  const whole = padded.slice(0, padded.length - amount.decimals);
  const fraction = padded.slice(padded.length - amount.decimals).replace(/0+$/, '');
  const body = fraction.length > 0 ? `${whole}.${fraction}` : whole;

  return negative ? `-${body}` : body;
}

/**
 * Drops every digit past `places`, toward zero, keeping the amount's scale.
 *
 * For a figure that must never overstate: a balance on display, or the share of one a preset commits.
 * Rounding half-up there could show a cent that is not in the account; truncating can only ever show
 * less than is there.
 */
export function truncateAmount(amount: Amount, places: number): Amount {
  if (!Number.isInteger(places) || places < 0) {
    throw new AmountError('Decimal places must be a non-negative integer.');
  }
  if (places >= amount.decimals) return amount;
  const factor = 10n ** BigInt(amount.decimals - places);
  return { baseUnits: (amount.baseUnits / factor) * factor, decimals: amount.decimals };
}

/**
 * An amount at exactly `places` decimals, grouped: a price at its market's tick. Digits past `places` are
 * dropped toward zero, never rounded up, and trailing zeros are kept, so a column of prices lines up.
 */
export function formatFixedWithCommas(amount: Amount, places: number): string {
  if (!Number.isInteger(places) || places < 0) {
    throw new AmountError('Decimal places must be a non-negative integer.');
  }
  const negative = amount.baseUnits < 0n;
  const magnitude = negative ? -amount.baseUnits : amount.baseUnits;
  const scaled = places >= amount.decimals
    ? magnitude * 10n ** BigInt(places - amount.decimals)
    : magnitude / 10n ** BigInt(amount.decimals - places);
  const digits = scaled.toString().padStart(places + 1, '0');
  const whole = places === 0 ? digits : digits.slice(0, -places);
  const fraction = places === 0 ? '' : digits.slice(-places);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const body = fraction.length === 0 ? grouped : `${grouped}.${fraction}`;

  return negative && scaled !== 0n ? `-${body}` : body;
}

export function formatAmountWithCommas(amount: Amount): string {
  const [whole = '0', fraction] = formatAmount(amount).split('.');
  const negative = whole.startsWith('-');
  const digits = negative ? whole.slice(1) : whole;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;

  return negative ? `-${body}` : body;
}

export function formatCompactTokenPrice(amount: Amount): string {
  const magnitude = amount.baseUnits < 0n ? -amount.baseUnits : amount.baseUnits;
  const unit = 10n ** BigInt(amount.decimals);
  const decimals = magnitude >= unit
    ? 2
    : subUnitDecimals(magnitude, amount.decimals);
  const body = formatRoundedMagnitude(magnitude, amount.decimals, decimals, true);

  return amount.baseUnits < 0n ? `-$${body}` : `$${body}`;
}

/**
 * Decimal places that leave four significant digits in a value below one unit.
 *
 * A sub-unit price is only legible by its significant digits: `0.00231` says as
 * much as `0.00231028` and fits a column, while `0.9877` keeps the precision
 * that matters at that magnitude. The count is clamped to the token's own scale
 * so the result is never padded past the precision the amount actually carries.
 */
const SUB_UNIT_SIGNIFICANT_DIGITS = 4;

function subUnitDecimals(magnitude: bigint, decimals: TokenDecimals): number {
  const leadingZeros = decimals - magnitude.toString().length;

  return Math.min(
    decimals,
    Math.max(leadingZeros, 0) + SUB_UNIT_SIGNIFICANT_DIGITS,
  );
}

export function formatCompactUsd(amount: Amount): string {
  const negative = amount.baseUnits < 0n;
  const magnitude = negative ? -amount.baseUnits : amount.baseUnits;
  const unit = 10n ** BigInt(amount.decimals);
  const scales = [
    { value: 1_000_000_000_000n, suffix: 'T' },
    { value: 1_000_000_000n, suffix: 'B' },
    { value: 1_000_000n, suffix: 'M' },
    { value: 1_000n, suffix: 'K' },
  ] as const;

  if (magnitude > 0n && magnitude * 100n < unit) {
    return negative ? '-<$0.01' : '<$0.01';
  }

  const scale = scales.find((candidate) => magnitude >= candidate.value * unit);

  if (scale !== undefined) {
    const hundredths = (magnitude * 100n + (scale.value * unit) / 2n) /
      (scale.value * unit);
    const fraction = (hundredths % 100n).toString().padStart(2, '0');
    const body = `${hundredths / 100n}.${fraction}`;

    return `${negative ? '-' : ''}$${body}${scale.suffix}`;
  }

  const body = formatRoundedMagnitude(magnitude, amount.decimals, 2, false);
  return `${negative ? '-' : ''}$${body}`;
}

export function formatDetailedUsd(amount: Amount): string {
  const negative = amount.baseUnits < 0n;
  const magnitude = negative ? -amount.baseUnits : amount.baseUnits;
  const body = formatRoundedMagnitude(magnitude, amount.decimals, 2, false);

  return `${negative ? '-' : ''}$${body}`;
}

/** A USD market price at cents precision, with a distinct display for positive sub-cent prices. */
export function formatPerpPrice(amount: Amount): string {
  if (amount.baseUnits > 0n && amount.baseUnits * 100n < 10n ** BigInt(amount.decimals)) {
    return '<$0.01';
  }
  return formatDetailedUsd(amount);
}

/**
 * Dollars and cents with the direction on the front, and a true minus rather than a hyphen below zero:
 * `+$0.42`, `−$1.07`. A figure that rounds to nothing carries no sign: `$0.00`. For a profit or loss,
 * where the direction is the point of the number.
 */
export function formatSignedDetailedUsd(amount: Amount): string {
  const negative = amount.baseUnits < 0n;
  const magnitude = formatDetailedUsd(negative ? { ...amount, baseUnits: -amount.baseUnits } : amount);
  if (magnitude === '$0.00') return magnitude;
  return `${negative ? '\u2212' : '+'}${magnitude}`;
}

function formatRoundedMagnitude(
  magnitude: bigint,
  sourceDecimals: TokenDecimals,
  targetDecimals: number,
  trimTrailingZeros: boolean,
): string {
  const factor = 10n ** BigInt(Math.max(sourceDecimals - targetDecimals, 0));
  const rounded = sourceDecimals > targetDecimals
    ? (magnitude + factor / 2n) / factor
    : magnitude * 10n ** BigInt(targetDecimals - sourceDecimals);
  const digits = rounded.toString().padStart(targetDecimals + 1, '0');
  const whole = targetDecimals === 0 ? digits : digits.slice(0, -targetDecimals);
  const fraction = targetDecimals === 0
    ? ''
    : digits.slice(-targetDecimals);
  const visibleFraction = trimTrailingZeros
    ? fraction.replace(/0+$/u, '')
    : fraction;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');

  return visibleFraction.length === 0
    ? grouped
    : `${grouped}.${visibleFraction}`;
}

function assertSameScale(left: Amount, right: Amount): void {
  if (left.decimals !== right.decimals) {
    throw new AmountError(
      `Cannot combine amounts with different scales (${left.decimals} and ${right.decimals}).`,
    );
  }
}

export function addAmounts(left: Amount, right: Amount): Amount {
  assertSameScale(left, right);

  return { baseUnits: left.baseUnits + right.baseUnits, decimals: left.decimals };
}

export function subtractAmounts(left: Amount, right: Amount): Amount {
  assertSameScale(left, right);

  return { baseUnits: left.baseUnits - right.baseUnits, decimals: left.decimals };
}

export function compareAmounts(left: Amount, right: Amount): -1 | 0 | 1 {
  assertSameScale(left, right);

  if (left.baseUnits < right.baseUnits) {
    return -1;
  }

  return left.baseUnits > right.baseUnits ? 1 : 0;
}

export function isNegativeAmount(amount: Amount): boolean {
  return amount.baseUnits < 0n;
}

/**
 * Renders a signed basis-point move as a percentage: `+1.24%`, `-0.30%`, `+0.00%`.
 *
 * Integer arithmetic throughout — the whole part is a division and the fraction is the
 * remainder — so a move never picks up float error between the venue and the screen.
 *
 * The sign is always printed, zero included. These are read down a column where the
 * direction is the whole point, and printing it means the value carries its own meaning
 * without depending on the colour behind it.
 */
export function formatSignedBpsPercent(basisPoints: number): string {
  const whole = Math.trunc(basisPoints);
  const magnitude = Math.abs(whole);
  const fraction = (magnitude % 100).toString().padStart(2, '0');

  return `${whole < 0 ? '-' : '+'}${Math.floor(magnitude / 100)}.${fraction}%`;
}

/**
 * Scales an amount by a basis-point rate (10_000 bps = 100%), used for fees and
 * asset weights. Truncates toward zero, which is the conservative direction for a
 * fee estimate, and is stated here so callers never assume rounding.
 */
export function applyBasisPoints(amount: Amount, basisPoints: number): Amount {
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new AmountError('Basis points must be a non-negative integer.');
  }

  return {
    baseUnits: (amount.baseUnits * BigInt(basisPoints)) / 10_000n,
    decimals: amount.decimals,
  };
}
