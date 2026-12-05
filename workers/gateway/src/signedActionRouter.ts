import {
  PHOENIX_FLIGHT_CONFIG_OPERATION, PHOENIX_FLIGHT_CONFIG_PATH, PHOENIX_FLIGHT_SIGN_OPERATION, PHOENIX_FLIGHT_SIGN_PATH,
} from '../../../src/integrations/perps/phoenix/phoenixFlightProtocol';
import {
  SWAP_EXIT_QUOTE_OPERATION, SWAP_EXIT_QUOTE_PATH, SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH,
  WALLET_SWAP_QUOTE_OPERATION, WALLET_SWAP_QUOTE_PATH,
} from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig, WorkerEnv } from './env';
import { errorResponse } from './gatewayResponses';
import { handleSwapBuildRequest, SWAP_BUILD_PATH } from './swapBuildHandler';
import { handleSwapQuoteRequest } from './swapExitQuoteHandler';
import { handleSwapTokenSearchRequest } from './swapTokenSearchHandler';

const operations = new Map([
  [SWAP_BUILD_PATH, 'swap.build'],
  [SWAP_EXIT_QUOTE_PATH, SWAP_EXIT_QUOTE_OPERATION],
  [WALLET_SWAP_QUOTE_PATH, WALLET_SWAP_QUOTE_OPERATION],
  [SWAP_TOKEN_SEARCH_PATH, SWAP_TOKEN_SEARCH_OPERATION],
  [PHOENIX_FLIGHT_CONFIG_PATH, PHOENIX_FLIGHT_CONFIG_OPERATION],
  [PHOENIX_FLIGHT_SIGN_PATH, PHOENIX_FLIGHT_SIGN_OPERATION],
]);

export function signedActionOperation(path: string): string | undefined {
  return operations.get(path);
}

export async function handleSignedAction(input: {
  readonly operation: string;
  readonly env: WorkerEnv;
  readonly config: GatewayConfig;
  readonly payload: unknown;
  readonly traceId: string;
}): Promise<{ readonly response: Response; readonly outcome: string; readonly upstreamMs?: number }> {
  const { operation, env, config, payload, traceId } = input;
  if (operation === PHOENIX_FLIGHT_CONFIG_OPERATION || operation === PHOENIX_FLIGHT_SIGN_OPERATION) {
    const { handlePhoenixFlightRequest } = await import('./phoenixFlightHandler');
    const response = await handlePhoenixFlightRequest({ env, payload, sign: operation === PHOENIX_FLIGHT_SIGN_OPERATION, traceId });
    return { response, outcome: response.ok ? 'ok' : 'rejected' };
  }
  if (config.jupiter === null) {
    return { response: errorResponse(503, 'swap_unavailable', 'Token swap is unavailable.', traceId), outcome: 'error' };
  }

  const swapInput = { config: config.jupiter, payload, traceId };
  if (operation === 'swap.build') return handleSwapBuildRequest(swapInput);
  if (operation === SWAP_TOKEN_SEARCH_OPERATION) return handleSwapTokenSearchRequest(swapInput);
  return handleSwapQuoteRequest({ ...swapInput, exitEstimate: operation === SWAP_EXIT_QUOTE_OPERATION });
}
