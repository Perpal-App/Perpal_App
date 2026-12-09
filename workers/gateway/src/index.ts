import { gatewayHeaders } from '../../../src/integrations/api/gatewayProtocol';
import { PRICE_ALERTS_OPERATION, PRICE_ALERTS_PATH } from '../../../src/integrations/price-alerts/protocol';
import { PORTFOLIO_DIGEST_OPERATION, PORTFOLIO_DIGEST_PATH } from '../../../src/integrations/solana/portfolioDigestProtocol';
import { SWAP_EXIT_QUOTE_OPERATION, WALLET_SWAP_QUOTE_OPERATION } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import {
  ConfigurationError,
  resolveConfig,
  type WorkerEnv,
} from './env';
import {
  corsHeaders,
  isOriginAllowed,
  readJsonBody,
  serverTiming,
} from './http';
import {
  AllProvidersUnavailableError,
  getProviderRouter,
} from './providerRouter';
import {
  beginIdempotentRequest,
  finishIdempotentRequest,
} from './idempotency';
import { authenticateRequest } from './requestAuth';
import { dispatchRpc } from './rpcDispatch';
import type { MethodClass } from './rpcAllowlist';
import {
  validateRpcPayload,
  type JsonRpcRequest,
} from './rpcValidation';
import { handleTelemetryRequest } from './telemetry';
import { routePublicData } from './publicDataRouter';
import {
  handlePublicRpcRequest,
  PUBLIC_RPC_PATH,
} from './publicRpcHandler';
import {
  errorResponse,
  healthResponse,
  JSON_HEADERS,
  logGatewayRequest,
} from './gatewayResponses';
import { handleSignedAction, signedActionOperation } from './signedActionRouter';
import { handlePriceAlerts } from './priceAlertsHandler';
import { handlePortfolioDigest } from './portfolioDigestHandler';
import { PRICE_ALERTS_OBJECT } from './priceAlertsState';

const MAX_RPC_BODY_BYTES = 256 * 1024;
const MAX_TELEMETRY_BODY_BYTES = 16 * 1024;
const MAX_ACTION_BODY_BYTES = 4 * 1024;
const MAX_ALERT_BODY_BYTES = 24 * 1024;

export { GatewayRequestState } from './requestState';
export { PriceAlertsState } from './priceAlertsState';

export default {
  async scheduled(_controller: ScheduledController, env: WorkerEnv): Promise<void> {
    await env.PRICE_ALERTS?.getByName(PRICE_ALERTS_OBJECT).tick();
  },
  async fetch(
    request: Request,
    env: WorkerEnv,
    context: { readonly waitUntil: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    const started = performance.now();
    const receivedAtMs = Date.now();
    const traceId = crypto.randomUUID();
    const url = new URL(request.url);
    let allowedOrigins: readonly string[] = [];

    const complete = (
      response: Response,
      outcome: string,
      operation: string,
      timings: Readonly<Record<string, number>> = {},
    ) => {
      const total = performance.now() - started;
      const headers = corsHeaders(request, allowedOrigins);

      for (const [name, value] of Object.entries(headers)) {
        response.headers.set(name, value);
      }

      response.headers.set('server-timing', serverTiming({ ...timings, total }));
      response.headers.set('x-perpal-trace-id', traceId);
      logGatewayRequest({
        traceId,
        route: url.pathname,
        operation,
        outcome,
        status: response.status,
        durationMs: Math.round(total),
      });
      return response;
    };

    const publicData = await routePublicData(request, env, context, traceId);

    if (publicData !== null) {
      return complete(
        publicData.response,
        publicData.outcome,
        publicData.operation,
        publicData.upstreamMs === undefined
          ? {}
          : { upstream: publicData.upstreamMs },
      );
    }

    let config;

    try {
      config = resolveConfig(env);
      allowedOrigins = config.corsAllowedOrigins;
    } catch (cause) {
      const missing = cause instanceof ConfigurationError ? cause.missing : [];
      return complete(
        errorResponse(
          503,
          'gateway_misconfigured',
          `Gateway is not configured: ${missing.join(', ')}`,
          traceId,
        ),
        'error',
        'config',
      );
    }

    if (url.pathname === PUBLIC_RPC_PATH) {
      const result = await handlePublicRpcRequest(
        request,
        env,
        getProviderRouter(config.providers),
        allowedOrigins,
        traceId,
      );
      return complete(
        result.response,
        result.outcome,
        `rpc.public.${result.operation}`,
        result.upstreamMs === undefined ? {} : { upstream: result.upstreamMs },
      );
    }

    if (!isOriginAllowed(request, allowedOrigins)) {
      return complete(
        errorResponse(403, 'origin_not_allowed', 'Origin is not allowed.', traceId),
        'rejected',
        'cors',
      );
    }

    if (request.method === 'OPTIONS') {
      return complete(new Response(null, { status: 204 }), 'ok', 'preflight');
    }

    if (url.pathname === '/health') {
      if (request.method !== 'GET') {
        return complete(
          errorResponse(405, 'method_not_allowed', 'Use GET.', traceId),
          'rejected',
          'health',
        );
      }

      return complete(
        await healthResponse({
          config,
          env,
          router: getProviderRouter(config.providers),
          traceId,
        }),
        'ok',
        'health',
      );
    }

    const actionOperation = url.pathname === PRICE_ALERTS_PATH ? PRICE_ALERTS_OPERATION
      : url.pathname === PORTFOLIO_DIGEST_PATH ? PORTFOLIO_DIGEST_OPERATION : signedActionOperation(url.pathname);
    if (actionOperation === undefined && !['/v1/rpc', '/v1/telemetry'].includes(url.pathname)) {
      return complete(
        errorResponse(404, 'not_found', 'Unknown route.', traceId),
        'rejected',
        'route',
      );
    }

    if (request.method !== 'POST') {
      return complete(
        errorResponse(405, 'method_not_allowed', 'Use POST.', traceId),
        'rejected',
        'http',
      );
    }

    if (
      env.REQUEST_STATE === undefined ||
      env.RATE_LIMITER === undefined ||
      env.GLOBAL_RATE_LIMITER === undefined
    ) {
      return complete(
        errorResponse(
          503,
          'security_state_unavailable',
          'Gateway security state is unavailable.',
          traceId,
        ),
        'error',
        'security',
      );
    }

    const validationStarted = performance.now();
    const bodyResult = await readJsonBody(
      request,
      url.pathname === '/v1/rpc'
        ? MAX_RPC_BODY_BYTES
        : actionOperation === PRICE_ALERTS_OPERATION
          ? MAX_ALERT_BODY_BYTES
          : actionOperation !== undefined
          ? MAX_ACTION_BODY_BYTES
          : MAX_TELEMETRY_BODY_BYTES,
    );

    if (!bodyResult.ok) {
      return complete(
        errorResponse(
          bodyResult.status,
          bodyResult.code,
          'Request body is invalid.',
          traceId,
        ),
        'rejected',
        'body',
        { validation: performance.now() - validationStarted },
      );
    }

    let operation: string;
    let methodClass: MethodClass | null = null;
    let batchRequests: readonly JsonRpcRequest[] | undefined;

    if (url.pathname === '/v1/rpc') {
      const validation = validateRpcPayload(bodyResult.payload);

      if (!validation.ok) {
        return complete(
          errorResponse(
            validation.status,
            validation.code,
            validation.message,
            traceId,
          ),
          'rejected',
          validation.operation,
        );
      }

      operation = validation.operation;
      methodClass = validation.methodClass;

      if (validation.batchRequests !== null) {
        batchRequests = validation.batchRequests;
      }
    } else {
      operation = actionOperation ?? 'telemetry.write';
    }

    const authStarted = performance.now();
    const isSwapRead = actionOperation === WALLET_SWAP_QUOTE_OPERATION ||
      actionOperation === SWAP_EXIT_QUOTE_OPERATION || actionOperation === 'swap.build';
    const cancelable = isSwapRead || actionOperation === PORTFOLIO_DIGEST_OPERATION;
    const authStages: Record<string, number> = {};
    const auth = await authenticateRequest({
      body: bodyResult.body,
      cluster: config.cluster,
      nowMs: Date.now(),
      operation,
      request,
      ...(cancelable ? { signal: request.signal, timings: authStages } : {}),
      security: {
        state: env.REQUEST_STATE,
        rateLimiter: env.RATE_LIMITER,
        globalRateLimiter: env.GLOBAL_RATE_LIMITER,
      },
    });
    const authDuration = performance.now() - authStarted;

    if (!auth.ok) {
      return complete(
        errorResponse(
          auth.status,
          auth.code,
          auth.code === 'state_unavailable' ? 'Gateway security state is unavailable.'
            : auth.code === 'rate_limited' ? 'Too many requests.'
              : auth.code === 'request_cancelled' ? (isSwapRead ? 'Swap request cancelled.' : 'Request cancelled.')
                : 'Request authorization failed.',
          traceId,
        ),
        'rejected',
        operation,
        { auth: authDuration, ...authStages },
      );
    }

    if (url.pathname === '/v1/telemetry') {
      const result = handleTelemetryRequest({
        dataset: env.TELEMETRY,
        payload: bodyResult.payload,
        traceId,
      });
      return complete(result.response, result.outcome, operation, {
        auth: authDuration,
      });
    }

    if (actionOperation !== undefined) {
      if (actionOperation === PORTFOLIO_DIGEST_OPERATION) {
        const result = await handlePortfolioDigest({
          config, env, payload: bodyResult.payload, signal: request.signal, traceId, state: auth.state, bodyHash: auth.bodyHash,
        });
        return complete(result.response, result.outcome, operation, {
          auth: authDuration, ...authStages,
          ...(result.upstreamMs === undefined ? {} : { upstream: result.upstreamMs }),
        });
      }
      const result = actionOperation === PRICE_ALERTS_OPERATION
        ? { ...await handlePriceAlerts({
            env, payload: bodyResult.payload, traceId, owner: auth.actorHash, bodyHash: auth.bodyHash,
            key: request.headers.get(gatewayHeaders.idempotencyKey),
          }), upstreamMs: undefined }
        : await handleSignedAction({ operation: actionOperation, config, payload: bodyResult.payload,
            requestStartedAt: started, signal: request.signal, traceId,
            ...(actionOperation === WALLET_SWAP_QUOTE_OPERATION
              ? { quoteClockOffsetMs: Number(request.headers.get(gatewayHeaders.timestamp)) - receivedAtMs }
              : {}) });
      return complete(result.response, result.outcome, operation, {
        auth: authDuration,
        ...authStages,
        ...(result.upstreamMs === undefined ? {} : { upstream: result.upstreamMs }),
      });
    }

    if (methodClass === null) {
      return complete(
        errorResponse(500, 'internal_error', 'Request classification failed.', traceId),
        'error',
        operation,
      );
    }

    let idempotencyStorageKey: string | null = null;

    if (methodClass === 'write') {
      try {
        const idempotency = await beginIdempotentRequest({
          bodyHash: auth.bodyHash,
          key: request.headers.get(gatewayHeaders.idempotencyKey),
          state: auth.state,
        });

        if (idempotency.status === 'invalid-key') {
          return complete(
            errorResponse(
              400,
              'idempotency_key_required',
              'A valid idempotency key is required for state-changing requests.',
              traceId,
            ),
            'rejected',
            operation,
            { auth: authDuration },
          );
        }

        if (idempotency.status === 'conflict') {
          return complete(
            errorResponse(
              409,
              'idempotency_conflict',
              'Idempotency key was already used for another request.',
              traceId,
            ),
            'rejected',
            operation,
          );
        }

        if (idempotency.status === 'in-flight') {
          return complete(
            errorResponse(409, 'request_in_flight', 'Request is already in flight.', traceId),
            'rejected',
            operation,
          );
        }

        if (idempotency.status === 'replay') {
          const response = new Response(idempotency.record.responseBody, {
              status: 200,
              headers: {
                ...JSON_HEADERS,
                'x-perpal-idempotency': 'replayed',
                'x-perpal-provider': idempotency.record.provider,
                'x-perpal-routing': idempotency.record.routing,
              },
            });
          return complete(
            response,
            'replayed',
            operation,
            { auth: authDuration },
          );
        }

        idempotencyStorageKey = idempotency.storageKey;
      } catch {
        return complete(
          errorResponse(503, 'state_unavailable', 'Request state is unavailable.', traceId),
          'error',
          operation,
        );
      }
    }

    const upstreamStarted = performance.now();
    const activeRouter = getProviderRouter(config.providers);
    let providerReplied = false;

    try {
      const result = await dispatchRpc(
        activeRouter,
        bodyResult.body,
        methodClass,
        batchRequests,
      );
      providerReplied = true;
      const responseBody = await result.response.text();

      if (idempotencyStorageKey !== null) {
        await finishIdempotentRequest(
          auth.state,
          idempotencyStorageKey,
          auth.bodyHash,
          responseBody,
          result,
        );
      }

      const response = new Response(responseBody, {
        status: 200,
        headers: {
          ...JSON_HEADERS,
          'x-perpal-provider': result.provider.id,
          'x-perpal-routing': result.routing,
          ...(idempotencyStorageKey !== null
            ? { 'x-perpal-idempotency': 'stored' }
            : {}),
        },
      });

      return complete(response, 'ok', operation, {
        auth: authDuration,
        upstream: performance.now() - upstreamStarted,
      });
    } catch (cause) {
      if (idempotencyStorageKey !== null && !providerReplied) {
        try {
          await auth.state.delete(idempotencyStorageKey);
        } catch {
          // Pending reservation expires after two minutes; never mask the RPC error.
        }
      }

      return complete(
        errorResponse(
          cause instanceof AllProvidersUnavailableError
              ? 503
              : 502,
          cause instanceof AllProvidersUnavailableError
              ? 'providers_unavailable'
              : 'upstream_failure',
          cause instanceof AllProvidersUnavailableError
              ? 'All RPC providers are currently unavailable.'
              : 'The RPC provider request failed.',
          traceId,
        ),
        'error',
        operation,
        {
          auth: authDuration,
          upstream: performance.now() - upstreamStarted,
        },
      );
    }
  },
};
