import { alertAssetSymbol, type PriceAlert } from '@/integrations/price-alerts/protocol';

export function usdAlertPrice(price: string): string {
  const [whole, fraction] = price.split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
  return `$${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

export function priceAlertTitle(alert: PriceAlert): string {
  return `${alertAssetSymbol(alert.asset)} spot ${alert.direction} ${usdAlertPrice(alert.target)}`;
}
