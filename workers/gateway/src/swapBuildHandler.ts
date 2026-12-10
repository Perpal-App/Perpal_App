import { base58 } from '@scure/base';
import { MAX_V0_SWAP_ACCOUNT_LOCKS } from '../../../src/integrations/solana/stablecoinSwapTypes';
import { readBoundedText } from './http';

import type { GatewayConfig } from './env';
import { errorResponse, JSON_HEADERS } from './gatewayResponses';
import { isJupiterNoRoute } from './jupiterNoRoute';
import { jupiterRateLimitResponse, observeJupiterRateLimit } from './jupiterRateLimit';

import { PublicReadCache } from './publicReadCache';

const buildReads = new PublicReadCache<{ readonly ok: boolean; readonly status: number; readonly body: string | null }>();

export const SWAP_BUILD_PATH = '/v1/swap/build';

const UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_U64 = (1n << 64n) - 1n;
const MAX_BUILD_ATTEMPTS = 3;
// Leave room for the compute-unit limit Perpal adds to Jupiter's transaction.
const JUPITER_BUILD_MAX_BYTES = 1_200;
const COMPUTE_BUDGET_PROGRAM_ID = 'ComputeBudget111111111111111111111111111111';

type SwapSymbol = 'SOL' | 'USDC' | 'USDT';
type SwapMode = 'legacy-stablecoin' | 'native-sol';

type SwapBuildPayload = {
  readonly amount: string;
  readonly inputMint: string;
  readonly mode: SwapMode;
  readonly outputMint: string;
  readonly taker: string;
};

type PayloadRejection = {
  readonly code: 'swap_amount_invalid' | 'swap_pair_invalid' | 'swap_taker_invalid';
  readonly message: string;
};

type ParsedPayload =
  | { readonly ok: true; readonly payload: SwapBuildPayload }
  | { readonly ok: false; readonly rejection: PayloadRejection };

export async function handleSwapBuildRequest(input: {
  readonly config: NonNullable<GatewayConfig['jupiter']>;
  readonly payload: unknown;
  readonly signal?: AbortSignal;
  readonly traceId: string;
}): Promise<{
  readonly response: Response;
  readonly outcome: 'ok' | 'error' | 'rejected';
  readonly upstreamMs?: number;
}> {
  const parsed = parsePayload(input.payload, input.config);
  if (!parsed.ok) {
    return {
      response: errorResponse(
        400,
        parsed.rejection.code,
        parsed.rejection.message,
        input.traceId,
      ),
      outcome: 'rejected',
    };
  }

  const payload = parsed.payload;
  const query = {
    amount: payload.amount,
    computeUnitPricePercentile: 'medium',
    inputMint: payload.inputMint,
    maxBytes: String(JUPITER_BUILD_MAX_BYTES),
    outputMint: payload.outputMint,
    payer: payload.taker,
    slippageBps: '50',
    taker: payload.taker,
    wrapAndUnwrapSol: payload.mode === 'native-sol' ? 'true' : 'false',
  };
  const url = new URL('/swap/v2/build', input.config.origin);
  url.search = new URLSearchParams(query).toString();

  const started = performance.now();
  const deadline = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  const signal = input.signal === undefined ? deadline : AbortSignal.any([deadline, input.signal]);

  try {
    let maxAccounts = MAX_V0_SWAP_ACCOUNT_LOCKS;
    for (let attempt = 0; attempt < MAX_BUILD_ATTEMPTS; attempt += 1) {
      signal.throwIfAborted();
      const limited = jupiterRateLimitResponse(url.origin, input.traceId);
      if (limited !== null) return { response: limited, outcome: 'rejected' };
      url.searchParams.set('maxAccounts', String(maxAccounts));
      const routeUrl = url.toString();
      const response = await buildReads.get(routeUrl, async (caller) => {
        const upstream = await fetch(routeUrl, { headers: { 'x-api-key': input.config.apiKey }, signal: caller });
        observeJupiterRateLimit(url.origin, upstream);
        const read = upstream.ok || upstream.status === 400
          ? await readBoundedText(upstream, MAX_RESPONSE_BYTES, caller) : null;
        if (read === null) void upstream.body?.cancel().catch(() => undefined);
        return { ok: upstream.ok, status: upstream.status, body: read?.ok === true ? read.body : null };
      }, signal);
      signal.throwIfAborted();
      const upstreamMs = performance.now() - started;
      if (!response.ok) {
        if (response.status === 429) {
          return {
            response: jupiterRateLimitResponse(url.origin, input.traceId) ??
              errorResponse(429, 'rate_limited', 'Jupiter is busy. Retrying shortly.', input.traceId),
            outcome: 'error',
            upstreamMs,
          };
        }
        const noRoute = response.status === 400 && response.body !== null && isJupiterNoRoute(response.body);
        return {
          response: errorResponse(
            noRoute ? 400 : 502,
            noRoute ? 'swap_route_unavailable' : 'swap_build_failed',
            noRoute
              ? 'Jupiter has no route for this amount. Change the amount and try again.'
              : 'The token swap could not be prepared.',
            input.traceId,
          ),
          outcome: noRoute ? 'rejected' : 'error',
          upstreamMs,
        };
      }

      const body = response.body;
      const shape = body === null ? null : readBuildShape(body, payload);
      if (shape === null) {
        return {
          response: errorResponse(502, 'swap_build_failed', 'The token swap could not be prepared.', input.traceId),
          outcome: 'error',
          upstreamMs,
        };
      }
      if (shape.accountLocks <= MAX_V0_SWAP_ACCOUNT_LOCKS && shape.validRouteSigners) {
        return {
          response: new Response(body, { status: 200, headers: JSON_HEADERS }),
          outcome: 'ok',
          upstreamMs,
        };
      }
      if (maxAccounts === 1) break;
      // Ask for a simpler route when the current route grants the payer extra privileges.
      maxAccounts = shape.validRouteSigners
        ? Math.max(1, maxAccounts - (shape.accountLocks - MAX_V0_SWAP_ACCOUNT_LOCKS) - 2)
        : Math.max(1, Math.min(maxAccounts - 8, 32));
    }

    return {
      response: errorResponse(400, 'swap_route_unavailable', 'No compatible swap route found.', input.traceId),
      outcome: 'rejected',
      upstreamMs: performance.now() - started,
    };
  } catch {
    if (input.signal?.aborted) {
      return {
        response: errorResponse(499, 'request_cancelled', 'Swap preparation cancelled.', input.traceId),
        outcome: 'rejected',
      };
    }
    const timedOut = deadline.aborted;
    return {
      response: errorResponse(
        502,
        timedOut ? 'swap_build_timeout' : 'swap_build_failed',
        timedOut
          ? 'The token swap timed out. Try again.'
          : 'The token swap could not be prepared.',
        input.traceId,
      ),
      outcome: 'error',
      upstreamMs: performance.now() - started,
    };
  }
}

function parsePayload(
  value: unknown,
  allowedMints: Pick<
    NonNullable<GatewayConfig['jupiter']>,
    'legacyStablecoinMints' | 'swapAssetMints'
  >,
): ParsedPayload {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return rejectedPair();
  }
  const payload = value as Record<string, unknown>;
  if (typeof payload.amount !== 'string' || !/^\d+$/u.test(payload.amount)) {
    return rejectedAmount();
  }
  try {
    const amount = BigInt(payload.amount);
    if (amount <= 0n || amount > MAX_U64) return rejectedAmount();
  } catch {
    return rejectedAmount();
  }

  if (typeof payload.taker !== 'string' || !isPublicKey(payload.taker)) {
    return rejectedTaker();
  }
  const pair = swapPair(payload, allowedMints);
  if (pair === null) return rejectedPair();
  return {
    ok: true,
    payload: {
      amount: payload.amount,
      inputMint: pair.inputMint,
      mode: pair.mode,
      outputMint: pair.outputMint,
      taker: payload.taker,
    },
  };
}

function swapPair(
  payload: Readonly<Record<string, unknown>>,
  mints: Pick<
    NonNullable<GatewayConfig['jupiter']>,
    'legacyStablecoinMints' | 'swapAssetMints'
  >,
): {
  readonly inputMint: string;
  readonly mode: SwapMode;
  readonly outputMint: string;
} | null {
  const rules: readonly {
    readonly first: SwapSymbol;
    readonly firstMint: string;
    readonly mode: SwapMode;
    readonly second: SwapSymbol;
    readonly secondMint: string;
  }[] = [
    {
      first: 'USDC',
      firstMint: mints.swapAssetMints.USDC,
      mode: 'native-sol',
      second: 'SOL',
      secondMint: mints.swapAssetMints.SOL,
    },
    {
      first: 'USDC',
      firstMint: mints.legacyStablecoinMints.USDC,
      mode: 'legacy-stablecoin',
      second: 'USDT',
      secondMint: mints.legacyStablecoinMints.USDT,
    },
  ];

  if (payload.inputSymbol !== undefined || payload.outputSymbol !== undefined) {
    if (
      !isSwapSymbol(payload.inputSymbol) ||
      !isSwapSymbol(payload.outputSymbol) ||
      payload.inputSymbol === payload.outputSymbol
    ) {
      return null;
    }
    const rule = rules.find(({ first, second }) =>
      (payload.inputSymbol === first && payload.outputSymbol === second) ||
      (payload.inputSymbol === second && payload.outputSymbol === first));
    if (rule === undefined) return null;
    const inputMint = payload.inputSymbol === rule.first
      ? rule.firstMint
      : rule.secondMint;
    const outputMint = payload.outputSymbol === rule.first
      ? rule.firstMint
      : rule.secondMint;
    if (
      (payload.inputMint !== undefined && payload.inputMint !== inputMint) ||
      (payload.outputMint !== undefined && payload.outputMint !== outputMint)
    ) {
      return null;
    }
    return { inputMint, mode: rule.mode, outputMint };
  }

  if (
    typeof payload.inputMint !== 'string' ||
    typeof payload.outputMint !== 'string' ||
    payload.inputMint === payload.outputMint ||
    !isPublicKey(payload.inputMint) || !isPublicKey(payload.outputMint)
  ) {
    return null;
  }
  return {
    inputMint: payload.inputMint,
    mode: payload.inputMint === mints.swapAssetMints.SOL || payload.outputMint === mints.swapAssetMints.SOL
      ? 'native-sol' : 'legacy-stablecoin',
    outputMint: payload.outputMint,
  };
}

function readBuildShape(body: string, request: SwapBuildPayload) {
  try {
    const value = JSON.parse(body) as Record<string, unknown>;
    const validQuote =
      value.inputMint === request.inputMint &&
      value.outputMint === request.outputMint &&
      value.inAmount === request.amount &&
      typeof value.outAmount === 'string' &&
      /^\d+$/u.test(value.outAmount) &&
      typeof value.otherAmountThreshold === 'string' &&
      /^\d+$/u.test(value.otherAmountThreshold) &&
      value.swapMode === 'ExactIn' &&
      value.slippageBps === 50 &&
      typeof value.blockhashWithMetadata === 'object' &&
      value.blockhashWithMetadata !== null;
    if (!validQuote || !Array.isArray(value.computeBudgetInstructions) ||
      !Array.isArray(value.setupInstructions) || !Array.isArray(value.otherInstructions)) return null;

    const instructions: unknown[] = [
      ...value.computeBudgetInstructions,
      ...value.setupInstructions,
      value.swapInstruction,
      ...value.otherInstructions,
    ];
    if (value.cleanupInstruction != null) instructions.push(value.cleanupInstruction);
    if (value.tipInstruction != null) instructions.push(value.tipInstruction);

    // SetComputeUnitLimit is inserted on the client. Lookup tables change encoding, not lock count.
    const keys = new Set([request.taker, COMPUTE_BUDGET_PROGRAM_ID]);
    let routeSigners = 0;
    let validRouteSigners = true;
    for (const instruction of instructions) {
      if (instruction === null || typeof instruction !== 'object') return null;
      const { programId, accounts } = instruction as Record<string, unknown>;
      if (typeof programId !== 'string' || !Array.isArray(accounts)) return null;
      keys.add(programId);
      for (const account of accounts as unknown[]) {
        if (account === null || typeof account !== 'object' ||
          !('pubkey' in account) || typeof account.pubkey !== 'string' ||
          !('isSigner' in account) || typeof account.isSigner !== 'boolean' ||
          !('isWritable' in account) || typeof account.isWritable !== 'boolean') return null;
        const { pubkey, isSigner, isWritable } = account;
        keys.add(pubkey);
        if (instruction !== value.swapInstruction) continue;
        if (isSigner) routeSigners += 1;
        if ((isSigner && pubkey !== request.taker) || (isWritable && pubkey === request.taker)) {
          validRouteSigners = false;
        }
      }
    }
    return { accountLocks: keys.size, validRouteSigners: validRouteSigners && routeSigners === 1 };
  } catch {
    return null;
  }
}

function isSwapSymbol(value: unknown): value is SwapSymbol {
  return value === 'SOL' || value === 'USDC' || value === 'USDT';
}

function isPublicKey(value: string): boolean {
  try {
    return base58.decode(value).length === 32;
  } catch {
    return false;
  }
}

function rejectedAmount(): ParsedPayload {
  return {
    ok: false,
    rejection: {
      code: 'swap_amount_invalid',
      message: 'Enter a valid token amount.',
    },
  };
}

function rejectedPair(): ParsedPayload {
  return {
    ok: false,
    rejection: {
      code: 'swap_pair_invalid',
      message: 'Select a supported swap pair.',
    },
  };
}

function rejectedTaker(): ParsedPayload {
  return {
    ok: false,
    rejection: {
      code: 'swap_taker_invalid',
      message: 'The selected Solana wallet is invalid.',
    },
  };
}
