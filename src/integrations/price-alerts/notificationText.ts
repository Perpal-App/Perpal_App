import { amountFromBaseUnits, formatAmountWithCommas } from '../../domain/money/amount';

import { alertAssetSymbol, alertPriceUnits, type AlertAsset } from './protocol';

export function usdAlertPrice(price: string): string {
  const [whole = '0', fraction] = price.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `$${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

/** A crossing uses its recorded observation and the alert target as the comparison base. */
export function priceAlertNotificationText(asset: AlertAsset, target: string, observed: string) {
  const symbol = alertAssetSymbol(asset);
  const threshold = alertPriceUnits(target);
  const difference = alertPriceUnits(observed) - threshold;
  const sign = difference < 0n ? '−' : '+';
  const scaled = (difference < 0n ? -difference : difference) * 10_000n;
  const change = difference === 0n ? '0%' : scaled < threshold ? `${sign}<0.01%`
    : `${sign}${formatAmountWithCommas(amountFromBaseUnits((scaled + threshold / 2n) / threshold, 2))}%`;
  return {
    line: `${symbol} ${compactPrice(target)}→${compactPrice(observed)}`,
    change,
    spoken: `${symbol} crossed ${usdAlertPrice(target)} at ${usdAlertPrice(observed)} (${change} from target)`,
  };
}

function compactPrice(price: string): string {
  const [whole = '0', fraction = ''] = price.split('.');
  const leadingZeros = fraction.search(/[1-9]/u);
  if (whole === '0' && leadingZeros >= 3) {
    const subscript = String(leadingZeros).replace(/\d/gu, (digit) => '₀₁₂₃₄₅₆₇₈₉'.charAt(Number(digit)));
    return `$0.0${subscript}${fraction.slice(leadingZeros, leadingZeros + 4)}`;
  }
  const decimals = whole === '0' ? Math.max(leadingZeros, 0) + 4 : 2;
  const visible = fraction.slice(0, decimals).replace(/0+$/u, '');
  return usdAlertPrice(visible === '' ? whole : `${whole}.${visible}`);
}
