import { randomUUID } from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import { GatewayError, postSignedGatewayRequest, type GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import {
  alertObject, PRICE_ALERTS_OPERATION, PRICE_ALERTS_PATH, parseAlertQuote, parsePriceAlert,
  type AlertAsset, type AlertQuote, type AlertRequest, type PriceAlert,
} from './protocol';

type Mutation = Extract<AlertRequest, { action: 'save' | 'remove' | 'device' }>;

async function request(signer: GatewayRequestSigner, body: AlertRequest, signal?: AbortSignal, idempotencyKey?: string) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Price alerts are unavailable.');
  return alertObject(await postSignedGatewayRequest<unknown>({
    body, signer, operation: PRICE_ALERTS_OPERATION, cluster: config.value.cluster,
    url: new URL(PRICE_ALERTS_PATH, config.value.api.origin).toString(),
    ...(signal === undefined ? {} : { signal }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  }));
}

export async function readPriceAlerts(signer: GatewayRequestSigner, signal?: AbortSignal): Promise<PriceAlert[]> {
  const data = await request(signer, { action: 'list' }, signal);
  if (!Array.isArray(data?.alerts)) throw new Error('Price alerts are unavailable.');
  return data.alerts.flatMap((value) => parsePriceAlert(value) ?? []);
}

export async function readAlertQuote(signer: GatewayRequestSigner, asset: AlertAsset, signal?: AbortSignal) {
  const data = await request(signer, { action: 'quote', asset }, signal);
  return parseAlertQuote(data?.quote);
}

export async function readWatchlistQuotes(signer: GatewayRequestSigner, assets: readonly AlertAsset[], signal?: AbortSignal) {
  const data = await request(signer, { action: 'watch', assets }, signal);
  const quotes = new Map<string, AlertQuote>();
  for (const [key, value] of Object.entries(alertObject(data?.quotes) ?? {})) {
    const quote = parseAlertQuote(value);
    if (quote !== null) quotes.set(key, quote);
  }
  return quotes;
}

export async function writePriceAlert(signer: GatewayRequestSigner, body: Mutation, signal?: AbortSignal) {
  const key = randomUUID();
  try {
    if ((await request(signer, body, signal, key))?.ok === true) return;
  } catch (cause) {
    if (signal?.aborted || !(cause instanceof GatewayError) || (cause.status !== 0 && cause.status !== 503)) throw cause;
    if ((await request(signer, body, signal, key))?.ok === true) return;
  }
  throw new Error('Price alert update could not be verified.');
}
