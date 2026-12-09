import { isSwapMint } from '../solana/swapExitQuoteProtocol';
import { isSwapTokenDecimals, type SwapToken } from '../solana/stablecoinSwapTypes';

export const PRICE_ALERTS_PATH = '/v1/alerts/price';
export const PRICE_ALERTS_OPERATION = 'price_alerts';
export const MAX_ACTIVE_ALERTS = 30;
export const MAX_ALERT_HISTORY = 40;
export const PRICE_ALERT_CHANNEL = 'price-alerts';
export const PRICE_ALERT_PUSH_TYPE = 'price-alert';
export const ALERT_DECIMALS = 16;
export const MAX_SAMPLE_AGE_MS = 5 * 60_000;

export const REFERENCE_ASSETS = [
  { kind: 'reference', id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  { kind: 'reference', id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
] as const;

export type AlertAsset = typeof REFERENCE_ASSETS[number] | {
  readonly kind: 'token';
  readonly token: SwapToken;
};
export type AlertDirection = 'above' | 'below';
export type AlertQuote = {
  readonly price: string; readonly observedAtMs: number; readonly change24h: string | null;
  readonly feed?: 'last-trade';
};
export type PriceAlert = {
  readonly id: string;
  readonly asset: AlertAsset;
  readonly direction: AlertDirection;
  readonly target: string;
  readonly createdAtMs: number;
  readonly trigger: AlertQuote | null;
};

export type AlertRequest =
  | { readonly action: 'list' }
  | { readonly action: 'quote'; readonly asset: AlertAsset }
  | { readonly action: 'watch'; readonly assets: readonly AlertAsset[] }
  | { readonly action: 'save'; readonly id: string; readonly asset: AlertAsset; readonly direction: AlertDirection; readonly target: string }
  | { readonly action: 'remove'; readonly id: string }
  | { readonly action: 'device'; readonly deviceId: string; readonly token: string | null };

export function alertAssetKey(asset: AlertAsset): string {
  return asset.kind === 'reference' ? asset.id : asset.token.mint;
}

export function alertAssetSymbol(asset: AlertAsset): string {
  return asset.kind === 'reference' ? asset.symbol : asset.token.symbol;
}

export function alertAssetName(asset: AlertAsset): string {
  return asset.kind === 'reference' ? asset.name : asset.token.name ?? asset.token.symbol;
}

export function alertObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function shortText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\p{C}]/gu, '').trim();
  return cleaned.length > 0 && cleaned.length <= limit ? cleaned : undefined;
}

export function parseAlertAsset(value: unknown): AlertAsset | null {
  const input = alertObject(value);
  if (input?.kind === 'reference') return REFERENCE_ASSETS.find((item) => item.id === input.id) ?? null;
  if (input?.kind !== 'token') return null;
  const token = alertObject(input.token);
  if (token === null || !isSwapMint(token.mint) || !isSwapTokenDecimals(token.decimals)) return null;
  const symbol = shortText(token.symbol, 16);
  if (symbol === undefined) return null;
  const name = shortText(token.name, 72);
  const imageUrl = typeof token.imageUrl === 'string' && token.imageUrl.length <= 512 &&
    /^https:\/\//iu.test(token.imageUrl) ? token.imageUrl : null;
  return { kind: 'token', token: { mint: token.mint, symbol, decimals: token.decimals, imageUrl, ...(name ? { name } : {}) } };
}

export function isAlertId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);
}

export function alertPrice(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,30})?$/u.test(value) || !/[1-9]/u.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const tail = fraction.replace(/0+$/u, '');
  return `${whole!.replace(/^0+(?=\d)/u, '')}${tail ? `.${tail}` : ''}`;
}

export function normalizedAlertTarget(value: unknown): string | null {
  const price = alertPrice(value);
  return price !== null && (price.split('.')[1]?.length ?? 0) <= ALERT_DECIMALS ? price : null;
}

/** Full precision of a price accepted by `alertPrice`. */
export function alertPriceUnits(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(30, '0'));
}

export function meetsAlertTarget(direction: AlertDirection, price: string, target: string): boolean {
  const observed = alertPriceUnits(price);
  const threshold = alertPriceUnits(target);
  return direction === 'above' ? observed >= threshold : observed <= threshold;
}

export function nextPriceAlertState(input: {
  direction: AlertDirection; target: string; armed: boolean; createdAtMs: number; lastSampleMs: number;
}, quote: AlertQuote, now: number): 'ignore' | 'arm' | 'wait' | 'trigger' {
  if (quote.observedAtMs <= Math.max(input.createdAtMs, input.lastSampleMs) ||
    quote.observedAtMs > now || now - quote.observedAtMs > MAX_SAMPLE_AGE_MS) return 'ignore';
  if (!meetsAlertTarget(input.direction, quote.price, input.target)) return 'arm';
  return input.armed ? 'trigger' : 'wait';
}

export function validExpoAlertToken(value: unknown): value is string {
  return typeof value === 'string' && /^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,128}\]$/u.test(value);
}

export function parseAlertRequest(value: unknown): AlertRequest | null {
  const input = alertObject(value);
  if (input?.action === 'list') return { action: 'list' };
  if (input?.action === 'quote') {
    const asset = parseAlertAsset(input.asset);
    return asset === null ? null : { action: 'quote', asset };
  }
  if (input?.action === 'watch' && Array.isArray(input.assets) && input.assets.length <= MAX_ACTIVE_ALERTS) {
    const assets = input.assets.map(parseAlertAsset);
    return assets.every((asset) => asset !== null) ? { action: 'watch', assets } : null;
  }
  if (input?.action === 'save') {
    const asset = parseAlertAsset(input.asset);
    const target = normalizedAlertTarget(input.target);
    if (!asset || !target || !isAlertId(input.id) || (input.direction !== 'above' && input.direction !== 'below')) return null;
    return { action: 'save', id: input.id, asset, direction: input.direction, target };
  }
  if (input?.action === 'remove' && isAlertId(input.id)) return { action: 'remove', id: input.id };
  if (input?.action === 'device' && isAlertId(input.deviceId) && (input.token === null || validExpoAlertToken(input.token))) {
    return { action: 'device', deviceId: input.deviceId, token: input.token };
  }
  return null;
}

export function parseAlertQuote(value: unknown): AlertQuote | null {
  const input = alertObject(value);
  const price = alertPrice(input?.price);
  if (price === null || typeof input?.observedAtMs !== 'number' || !Number.isSafeInteger(input.observedAtMs) ||
    input.observedAtMs <= 0) return null;
  const change = input.change24h;
  return {
    price, observedAtMs: input.observedAtMs,
    change24h: typeof change === 'string' && /^-?\d{1,12}(\.\d{1,18})?$/u.test(change) ? change : null,
    ...(input.feed === 'last-trade' ? { feed: 'last-trade' as const } : {}),
  };
}

export function parsePriceAlert(value: unknown): PriceAlert | null {
  const input = alertObject(value);
  if (!isAlertId(input?.id) || (input?.direction !== 'above' && input?.direction !== 'below') ||
    typeof input.createdAtMs !== 'number' || !Number.isSafeInteger(input.createdAtMs) || input.createdAtMs <= 0) return null;
  const asset = parseAlertAsset(input.asset);
  const target = normalizedAlertTarget(input.target);
  const trigger = input.trigger === null ? null : parseAlertQuote(input.trigger);
  if (asset === null || target === null || (trigger === null && input.trigger !== null)) return null;
  return { id: input.id, asset, target, direction: input.direction, createdAtMs: input.createdAtMs, trigger };
}
