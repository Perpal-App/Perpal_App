import { alertAssetSymbol, type PriceAlert } from '@/integrations/price-alerts/protocol';
import { usdAlertPrice } from '@/integrations/price-alerts/notificationText';

export { usdAlertPrice };

export function priceAlertTitle(alert: PriceAlert): string {
  return `${alertAssetSymbol(alert.asset)} spot ${alert.direction} ${usdAlertPrice(alert.target)}`;
}
