import {
  SWAP_EXIT_QUOTE_OPERATION, SWAP_EXIT_QUOTE_PATH, SWAP_TOKEN_SEARCH_OPERATION, SWAP_TOKEN_SEARCH_PATH,
  WALLET_SWAP_QUOTE_OPERATION, WALLET_SWAP_QUOTE_PATH,
} from '../../../src/integrations/solana/swapExitQuoteProtocol';

import type { GatewayConfig } from './env';
import { errorResponse } from './gatewayResponses';
import { handleSwapBuildRequest, SWAP_BUILD_PATH } from './swapBuildHandler';
import { handleSwapQuoteRequest } from './swapExitQuoteHandler';
import { handleSwapTokenSearchRequest } from './swapTokenSearchHandler';

const operations = new Map([
  [SWAP_BUILD_PATH, 'swap.build'],
  [SWAP_EXIT_QUOTE_PATH, SWAP_EXIT_QUOTE_OPERATION],
  [WALLET_SWAP_QUOTE_PATH, WALLET_SWAP_QUOTE_OPERATION],
  [SWAP_TOKEN_SEARCH_PATH, SWAP_TOKEN_SEARCH_OPERATION],
]);

export function signedActionOperation(path: string): string | undefined {
  return operations.get(path);
}

export async function handleSignedAction(input: {
  readonly operation: string;
  readonly config: GatewayConfig;
  readonly payload: unknown;
  readonly quoteClockOffsetMs?: number;
  readonly requestStartedAt: number;
  readonly signal: AbortSignal;
  readonly traceId: string;
}): Promise<{ readonly response: Response; readonly outcome: string; readonly upstreamMs?: number }> {
  const { operation, config, payload, traceId } = input;
  if (config.jupiter === null) {
    return { response: errorResponse(503, 'swap_unavailable', 'Token swap is unavailable.', traceId), outcome: 'error' };
  }

  const swapInput = { config: config.jupiter, payload, traceId };
  if (operation === 'swap.build') return handleSwapBuildRequest({ ...swapInput, signal: input.signal });
  if (operation === SWAP_TOKEN_SEARCH_OPERATION) return handleSwapTokenSearchRequest({ ...swapInput, signal: input.signal });
  return handleSwapQuoteRequest({ ...swapInput, signal: input.signal, requestStartedAt: input.requestStartedAt,
    ...(input.quoteClockOffsetMs === undefined ? {} : { quoteClockOffsetMs: input.quoteClockOffsetMs }),
    exitEstimate: operation === SWAP_EXIT_QUOTE_OPERATION });
}
