const VALUE = /^[+-]?(\$?)([\d,]+)(?:\.(\d+))?(.*)$/u;

/**
 * An event's amount for its history row: no sign (the title and the colour say which way it went),
 * two decimals, cut rather than rounded so a row never shows more than moved ("0.0027 SOL" reads
 * "<0.01 SOL", "12.052417 USDC" reads "12.05 USDC"). The exact figure is the details card's job.
 */
export function shortActivityValue(value: string): string {
  const match = VALUE.exec(value);
  if (match === null) return unsigned(value);
  const [, dollar = '', whole = '0', fraction = '', rest = ''] = match;
  const cents = fraction.padEnd(2, '0').slice(0, 2);
  const zero = /^[0,]+$/u.test(whole) && cents === '00';
  if (zero && /^0*$/u.test(fraction)) return `${dollar}0.00${rest}`;
  if (zero) return `<${dollar}0.01${rest}`;
  return `${dollar}${whole}.${cents}${rest}`;
}

/** The exact amount for the details card, unsigned like the row. */
export function exactActivityValue(value: string): string {
  return unsigned(value);
}

function unsigned(value: string): string {
  return value.replace(/^[+-]/u, '');
}

/** When it happened, in full: "Sep 28, 2025, 4:12 PM" in the reader's locale. */
export function activityDateTime(createdAtMs: number): string {
  return dateTime.format(createdAtMs);
}

const dateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  month: 'short',
  year: 'numeric',
});
const monthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const yearMonthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The day an event falls on, for grouping: Today, Yesterday, then "Dec 5" (with the year if not this year). */
export function activityDayLabel(createdAtMs: number, nowMs: number = Date.now()): string {
  const day = new Date(createdAtMs);
  const today = new Date(nowMs);
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(day)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return (day.getFullYear() === today.getFullYear() ? monthDay : yearMonthDay).format(day);
}
