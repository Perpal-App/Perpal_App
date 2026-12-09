import { createPhoenixClient, type PhoenixClient } from '@ellipsis-labs/rise';

import { readAppConfig } from '@/config/appConfig';

let connection: { origin: string; client: PhoenixClient } | null = null;

export function disposePhoenixClient(): void {
  const current = connection;
  connection = null;
  current?.client.dispose();
}

export function phoenixClient(origin: string): PhoenixClient {
  if (connection?.origin === origin) return connection.client;
  const config = readAppConfig();
  if (!config.ok || origin !== config.value.perps.phoenixApiOrigin) {
    throw new Error('Phoenix mainnet configuration is unavailable.');
  }
  disposePhoenixClient();
  const client = createPhoenixClient({
    apiUrl: origin,
    rpcUrl: config.value.api.publicRpcUrl,
    ws: { url: `${config.value.perps.phoenixWsOrigin}/v1/ws` },
    // Longer Retry-After windows are handled by polling callers, outside an order's review window.
    timeout: 4_000,
    rateLimitRetry: { maxRetries: 1, maxTotalWaitMs: 1_250, fallbackDelayMs: 750 },
    rateLimitCooldown: { maxDelayMs: 1_250, fallbackDelayMs: 750 },
  });
  connection = { origin, client };
  return client;
}

