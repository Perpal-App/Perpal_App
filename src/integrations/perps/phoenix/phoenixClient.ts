import { createPhoenixClient, PhoenixHttpClient, type PhoenixClient } from '@ellipsis-labs/rise';

import { readAppConfig } from '@/config/appConfig';

let connection: { origin: string; client: PhoenixClient } | null = null;
let marketData: { origin: string; api: PhoenixHttpClient } | null = null;
export const PHOENIX_MARKET_READ_DEADLINE_MS = 15_000;

export function disposePhoenixClient(): void {
  const current = connection;
  connection = null;
  marketData = null;
  current?.client.dispose();
}

function phoenixConfig(origin: string) {
  const config = readAppConfig();
  if (!config.ok || origin !== config.value.perps.phoenixApiOrigin) {
    throw new Error('Phoenix mainnet configuration is unavailable.');
  }
  return config.value;
}

export function phoenixMarketDataApi(origin: string): PhoenixHttpClient {
  if (marketData?.origin === origin) return marketData.api;
  phoenixConfig(origin);
  const api = new PhoenixHttpClient({
    apiUrl: origin,
    timeout: PHOENIX_MARKET_READ_DEADLINE_MS,
    rateLimitRetry: false,
    rateLimitCooldown: false,
  });
  marketData = { origin, api };
  return api;
}

export function phoenixClient(origin: string): PhoenixClient {
  if (connection?.origin === origin) return connection.client;
  const config = phoenixConfig(origin);
  if (connection !== null) disposePhoenixClient();
  const client = createPhoenixClient({
    apiUrl: origin,
    rpcUrl: config.api.publicRpcUrl,
    ws: { url: `${config.perps.phoenixWsOrigin}/v1/ws` },
    // Longer Retry-After windows are handled by polling callers, outside an order's review window.
    timeout: 4_000,
    rateLimitRetry: { maxRetries: 1, maxTotalWaitMs: 1_250, fallbackDelayMs: 750 },
    rateLimitCooldown: { maxDelayMs: 1_250, fallbackDelayMs: 750 },
  });
  connection = { origin, client };
  return client;
}

