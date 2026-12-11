import { isAlertId, parseAlertRequest } from '../../../src/integrations/price-alerts/protocol';
import type { WorkerEnv } from './env';
import { errorResponse, jsonResponse } from './gatewayResponses';
import { PRICE_ALERTS_OBJECT } from './priceAlertsState';

export async function handlePriceAlerts(input: {
  env: WorkerEnv; payload: unknown; traceId: string; owner: string; bodyHash: string; key: string | null;
}) {
  const reject = (status: number, code: string, message: string) => ({
    response: errorResponse(status, code, message, input.traceId), outcome: status >= 500 ? 'error' : 'rejected',
  });
  const action = parseAlertRequest(input.payload);
  if (action === null) return reject(400, 'alert_invalid', 'Check your price alert details.');
  const changing = action.action === 'save' || action.action === 'remove' || action.action === 'device';
  if (changing && !isAlertId(input.key)) return reject(400, 'idempotency_key_required', 'A request key is required.');
  if (input.env.PRICE_ALERTS === undefined) return reject(503, 'alerts_unavailable', 'Price alerts are unavailable.');
  try {
    const result = await input.env.PRICE_ALERTS.getByName(PRICE_ALERTS_OBJECT).request(
      input.owner, action, input.key ?? '', input.bodyHash,
    );
    if ('error' in result) {
      if (result.error === 'alert_limit') return reject(409, result.error, 'Remove a price alert before adding another.');
      if (result.error === 'push_unavailable') return reject(503, result.error, 'Phone notifications are unavailable.');
      return reject(409, result.error, 'This alert changed. Open it again to edit.');
    }
    const response = jsonResponse(result);
    response.headers.set('cache-control', 'no-store');
    return { response, outcome: 'ok' };
  } catch {
    return reject(503, 'alerts_unavailable', 'Price alerts are unavailable. Try again.');
  }
}
